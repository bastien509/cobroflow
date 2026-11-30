"""Captures README screenshots from the live web app (fresh anonymous account + demo data).
Run: python client/tools/shots.py  → docs/img/*.jpg
"""
import asyncio
from pathlib import Path

from playwright.async_api import async_playwright

OUT = Path(__file__).resolve().parents[2] / 'docs' / 'img'
OUT.mkdir(parents=True, exist_ok=True)
URL = 'https://petiht.com/cobroflow/app.html'


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel='chrome')
        page = await b.new_page(viewport={'width': 1280, 'height': 800}, device_scale_factor=1)

        async def shot(name):
            await page.wait_for_timeout(800)
            await page.screenshot(path=str(OUT / f'{name}.png'))

        await page.goto(URL)
        await page.wait_for_selector('#seed', timeout=30000)
        await page.click('#seed')
        await page.wait_for_selector('.money-card', timeout=30000)
        await shot('dashboard')

        await page.click('.nav [data-view=today]')
        await shot('today')

        # Account: draft a reminder (cloud, anonymized) and understand a reply.
        await page.click('.acct >> text=Pedro')
        await page.click('#draft')
        await page.wait_for_selector('#draft-text', timeout=90000)
        await page.fill('#reply-in', 'Estoy esperando que me paguen mañana. El viernes te transfiero.')
        await page.click('#reply-go')
        await page.wait_for_selector('#apply-reply', timeout=90000)
        await page.evaluate("document.querySelector('#sheet').scrollTop = 0")
        await shot('account')
        await page.evaluate("document.querySelector('#reply-out').scrollIntoView({block:'center'})")
        await shot('reply')
        await page.evaluate("document.querySelector('#sheet').close()")

        # Receipt with a reused reference (consent accepted for the cloud read).
        await page.click('.nav [data-view=receipts]')
        await page.click('[data-sample=dup]')
        await page.wait_for_function("document.querySelector('#consent').open", timeout=30000)
        await page.evaluate("document.querySelector('#consent').close('yes')")
        await page.wait_for_selector('#rcpt-out .verdict', timeout=90000)
        await page.evaluate("document.querySelector('#rcpt-out .verdict').scrollIntoView({block:'start'})")
        await shot('receipt')

        await page.click('.nav [data-view=inspector]')
        await shot('inspector')
        await page.evaluate("document.querySelector('.log-item details')?.setAttribute('open','')")
        await page.evaluate("document.querySelector('.log-item')?.scrollIntoView({block:'start'})")
        await shot('inspector-log')

        await page.goto(URL.replace('app.html', ''))
        await shot('landing')
        await b.close()


asyncio.run(main())
