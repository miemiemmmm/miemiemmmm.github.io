"""Check fresh fragment navigation and research figures with Playwright Chromium."""
import sys

from playwright.sync_api import sync_playwright


def check_anchor(browser, base, viewport, target, direct):
    # A fresh document is essential: a second jump after loading the demo
    # would succeed even if its initial placeholder had the wrong height.
    page = browser.new_page(viewport=viewport)
    fragment = '#' + target
    page.goto(base + (fragment if direct else ''))
    if not direct:
        page.locator(f'.hero a[href="{fragment}"]').click()
    page.wait_for_url(base + fragment)
    page.wait_for_function(
        """id => {
          const title = document.querySelector(id + ' h2').getBoundingClientRect();
          return title.top >= document.querySelector('nav').getBoundingClientRect().bottom
            && title.bottom <= innerHeight;
        }""", arg=fragment, timeout=5000)
    # Check again once native smooth scrolling has settled.
    page.wait_for_timeout(900)
    title = page.locator(fragment + ' h2').bounding_box()
    assert page.locator('nav').bounding_box()['height'] <= title['y']
    assert title['y'] + title['height'] <= viewport['height']
    page.close()


def check_research(browser, base):
    page = browser.new_page(viewport={'width': 390, 'height': 844},
                            is_mobile=True, has_touch=True, reduced_motion='reduce')
    page.goto(base + '#research')
    summary = page.locator('.field summary')
    summary.filter(has_text='Nearl').tap()
    acgui = summary.filter(has_text='ACGui')
    acgui.evaluate('el => window.scrollBy(0, el.getBoundingClientRect().top - 470)')
    top = acgui.bounding_box()['y']
    acgui.tap()
    assert abs(acgui.bounding_box()['y'] - top) < 2
    summary.filter(has_text='FEater').tap()
    for link in page.locator('.figure-link').all():
        link.scroll_into_view_if_needed()
        before = page.evaluate('scrollY')
        link.tap()
        image = page.locator('#figure-viewer img')
        image.evaluate('img => img.decode()')
        image.tap()
        assert page.locator('.figure-scroll').evaluate('el => el.scrollWidth > el.clientWidth')
        page.keyboard.press('Escape')
        assert page.locator('#figure-viewer').is_hidden()
        assert abs(page.evaluate('scrollY') - before) < 2
    page.close()


if __name__ == '__main__':
    base = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8000').rstrip('/') + '/'
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width, height in [(1366, 768), (390, 844)]:
            for target in ['publications', 'contact']:
                for direct in (True, False):
                    check_anchor(browser, base, dict(width=width, height=height), target, direct)
            print(f'First navigation passed at {width}px')
        check_research(browser, base)
        print('Research expansion and figure zoom passed')
        browser.close()
