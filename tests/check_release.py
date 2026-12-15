"""Проверка чтения общего реестра без внесения записей."""
import os
from getpass import getpass
from playwright.sync_api import sync_playwright

url = os.getenv("MFC_URL", "http://localhost:3019/")
with sync_playwright() as pw:
    proxy = {"server": os.environ["HTTPS_PROXY"], "bypass": "localhost,127.0.0.1"} if os.getenv("HTTPS_PROXY") else None
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), proxy=proxy)
    try:
        for role in ["operator", "admin"]:
            page = browser.new_page(locale="ru-RU")
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            assert page.goto(url).ok
            page.fill("[name=login]", os.getenv("MFC_" + role.upper() + "_LOGIN", role))
            password = os.getenv("MFC_" + role.upper() + "_PASSWORD") or getpass("Пароль " + role + " ")
            page.fill("#pass", password)
            page.click("#login [type=submit]")
            page.wait_for_selector("header")
            assert page.evaluate("me.role") == role
            assert page.evaluate("db.templates.length") > 0
            page.evaluate("db.templates.forEach(validateTemplate)")
            page.click("nav [data-id=archive]")
            page.wait_for_selector("#archive")
            assert page.locator(".transfer [data-action=import]").count() == (1 if role == "admin" else 0)
            with page.expect_response(lambda r: "/auth/v1/logout" in r.url and r.request.method == "POST"):
                page.click("[data-action=exit]")
            page.wait_for_selector("#login")
            assert page.evaluate("!db && !session && !me")
            assert not errors, errors
            page.close()
    finally:
        browser.close()
print("Доступ обеих ролей проверен.")
