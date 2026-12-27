"""Run the classroom flows against a temporary loopback server with Playwright."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def review(page, url):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(5000)
    page.goto(url)
    page.wait_for_selector('.grapheme-view')
    click = page.click
    find = page.locator
    for width, height in [(320, 568), (375, 812), (667, 375), (768, 1024), (1366, 768)]:
        page.set_viewport_size(dict(width=width, height=height))
        for panel in ('words', 'sentences', 'graphemes'):
            click('.tab-' + panel)
            assert page.evaluate("""() => [...document.querySelectorAll(
                '.tab, .tools button, .nav-button, #settingsButton'
            )].filter(b => !b.hidden).every(b => {
                const r = b.getBoundingClientRect();
                return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
            })"""), (width, panel)
    click('.tab-words')
    click('#step')
    click('.tab-graphemes')
    click('.tab-words')
    assert find('.revealed').count() == 1
    if find('.sound-box').count() > 1:
        click('#all')
    assert find('.revealed').count() == find('.sound-box').count()
    click('#all')
    assert find('.revealed').count() == 0
    click('#flag')
    click('#settingsButton')
    page.keyboard.press('Shift+Tab')
    assert page.evaluate('document.activeElement.id') == 'saveSettingsButton'
    find('#limit').select_option('5')
    page.fill('#include', 'sh')
    page.fill('#exclude', 'ee')
    page.fill('#presetName', 'Demo')
    click('#saveSettingsButton')
    for n in range(1, 6):
        parts = [part.lower() for part in find('.box-face-back').all_text_contents()]
        assert 'sh' in parts and 'ee' not in parts
        assert find('#itemStatus').inner_text().startswith(f'{n} of 5')
        click('#nextButton')
    assert find('#itemStatus').inner_text() == '1 of 5'
    click('#settingsButton')
    click('#resetSettingsButton')
    click('#closeSettingsButton')
    click('#settingsButton')
    assert find('#limit').input_value() == '5'
    click('#resetSettingsButton')
    find('#preset').select_option('0')
    assert find('#include').input_value() == 'sh'
    page.fill('#include', 'i_e')
    click('#saveSettingsButton')
    click('#all')
    page.wait_for_selector('.silent-e')
    click('.tab-sentences')
    click('#all')
    click('#step')
    assert len(find('.sentence-text').inner_text().split()) == 1
    click('#nextButton')
    click('#backButton')
    assert find('#itemStatus').inner_text().startswith('1 of ')
    page.add_init_script("""
        Object.defineProperty(window, 'localStorage', {
          get() { throw new DOMException('Denied', 'SecurityError'); }
        });
        const original = window.fetch;
        window.fetch = (...args) => new Promise(resolve =>
          setTimeout(() => resolve(original(...args)), 500));
    """)
    page.route('**/sentences.json', lambda route: route.abort())
    page.reload(wait_until='domcontentloaded')
    click('.tab-words')
    page.wait_for_selector('.word-view')
    click('.tab-sentences')
    page.wait_for_selector('.state-message')
    click('.tab-graphemes')
    page.wait_for_selector('.grapheme-view')
    assert not errors, errors
    print('Classroom checks passed')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(ROOT))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as runner:
            browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            review(browser.new_page(reduced_motion='reduce'), f'http://127.0.0.1:{server.server_port}/')
            browser.close()
        server.shutdown()
