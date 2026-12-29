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


async def test_citation_markers_become_source_pills(page):
    html = await page.evaluate("""async () => {
      const { parse } = await import('/assets/js/markdown.js');
      const sources = [
        { n: 3, site: '天气网', title: '北京今日晴', url: 'https://example.com/a' },
        { n: 4, site: '中央气象台', title: '北京天气预报', url: 'https://example.com/b' },
      ];
      return parse('晴转多云。[3][4] 未知 [9]，代码 `[3]`。', sources)[0].html;
    }""")
    assert html.count('class="cite"') == 2
    assert '天气网' in html and '中央气象台' in html
    assert '[3][4]' not in html and '[9]' in html and '<code>[3]</code>' in html



async def test_phone_sidebar_row_switches_on_first_tap(page):
    first, second = await new_chat(page), await new_chat(page)
    phone = await page.context.browser.new_page(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    await phone.goto(page.url.split('#')[0])
    await phone.wait_for_selector("#composer")
    await show(phone, first)
    await phone.tap("[aria-label='打开菜单']")
    await phone.wait_for_selector(".side.drawer .row-more")
    opacity = await phone.eval_on_selector(".side.drawer .row-more", "el => getComputedStyle(el).opacity")
    assert float(opacity) > 0
    # The … button opens its menu without switching chats.
    await phone.tap(f".side.drawer a[href='#/c/{second}'] + .row-more")
    await phone.wait_for_selector("[role='menu']")
    assert await phone.evaluate("() => location.hash") == f"#/c/{first}"
    await phone.keyboard.press("Escape")
    # One tap on the row itself switches and closes the drawer.
    await phone.tap(f".side.drawer a[href='#/c/{second}']")
    await phone.wait_for_function(f"() => location.hash === '#/c/{second}'")
    await phone.wait_for_selector(".side.drawer", state="detached")
    await phone.close()


async def test_phone_effort_switch_is_optimistic(page):
    import asyncio
    chat = await new_chat(page)
    phone = await page.context.browser.new_page(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    await phone.goto(page.url.split('#')[0])
    await phone.wait_for_selector("#composer")
    await show(phone, chat)
    await phone.wait_for_selector("[aria-label='添加文件等']")
    # Hold the save request open: the check must move on the tap, not on reply.
    release = asyncio.Event()
    async def slow_patch(route):
        await release.wait()
        await route.continue_()
    await phone.route("**/api/chats/*", slow_patch)
    await phone.tap("[aria-label='添加文件等']")
    await phone.wait_for_selector("[role='menuitemradio']")
    await phone.tap("[role='menuitemradio']:has-text('低')")
    checked = await phone.eval_on_selector_all(
        "[role='menuitemradio']", "els => els.filter(e => e.getAttribute('aria-checked') === 'true').map(e => e.textContent)")
    assert len(checked) == 1 and '低' in checked[0]
    release.set()
    await phone.wait_for_timeout(300)
    await phone.close()
