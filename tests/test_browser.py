"""The page in a real browser: what the other tests can't see, because the client has no build step to catch it.
Skipped without Playwright: `pip install -e '.[dev,browser]' && playwright install chromium`."""
from __future__ import annotations

import pytest

from agentwebui.server import create_app

playwright = pytest.importorskip("playwright.async_api")


@pytest.fixture
async def page(settings_for, fake_openai, aiohttp_server):
    """The home page, open in Chromium, with a fake model provider. An error that nothing in the client caught
    fails the test."""
    server = await aiohttp_server(create_app(settings_for(fake_openai=fake_openai)))
    async with playwright.async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page()
        page.set_default_timeout(10_000)
        errors: list[str] = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(str(server.make_url("/")))
        await page.wait_for_selector("#composer")
        yield page
        await browser.close()
    assert errors == []


async def new_chat(page, model: str = "small") -> str:
    chat = await (await page.request.post(f"{page.url.split('#')[0]}api/chats",
                                          data={"target": f"model:local/{model}"})).json()
    return chat["id"]


async def show(page, chat: str) -> None:
    await page.evaluate("id => { location.hash = `#/c/${id}`; }", chat)


async def say(page, text: str) -> None:
    await page.fill("#composer", text)
    await page.press("#composer", "Enter")


async def test_a_reply_shows_and_is_there_after_switching_chats(page):
    first, second = await new_chat(page), await new_chat(page)
    await show(page, first)
    await say(page, "one fish")
    await page.wait_for_selector(".msg-ai >> text=Hello there")
    await show(page, second)
    await page.wait_for_selector(".msg-ai", state="detached")
    await say(page, "two fish")
    await page.wait_for_selector(".msg-ai >> text=Hello there")
    await show(page, first)
    await page.wait_for_selector(".msg-ai >> text=Hello there")


async def test_leaving_and_reopening_a_chat_that_is_still_running(page):
    done, running = await new_chat(page), await new_chat(page, "slow")
    await show(page, done)
    await say(page, "one fish")
    await page.wait_for_selector(".msg-ai >> text=Hello there")
    await show(page, running)
    await page.wait_for_selector(".msg-ai", state="detached")
    await say(page, "take your time")
    await page.wait_for_selector("[aria-label='停止回复']")
    await show(page, done)
    await page.wait_for_selector(".msg-ai >> text=Hello there")
    await show(page, running)
    await page.wait_for_selector("[aria-label='停止回复']")
    await page.click("[aria-label='停止回复']")


async def test_home_notification_button_opens_notification_settings(page):
    await page.click(".home-header [aria-label='通知']")
    await page.wait_for_function("() => location.hash === '#/settings/notifications'")
