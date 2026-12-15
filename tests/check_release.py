"""Проверка релиза в изолированном профиле Chromium. Не меняет рабочую базу."""
import os
from getpass import getpass
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright


def check(page, operator_password, admin_password, directory):
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    root = os.getenv("MFC_URL", "http://localhost:3000/")
    assert page.goto(root).status == 200

    def click(action, key=None):
        selector = f'[data-action="{action}"]'
        if key is not None:
            selector += f'[data-id="{key}"]'
        page.locator(selector).first.click()

    def login(user, password):
        page.fill('#login [name=login]', user)
        page.fill('#pass', password)
        page.click('#login [type=submit]')
        page.wait_for_selector("header")

    page.wait_for_selector("#login")
    assert page.locator("[data-action=quick],nav").count() == 0
    assert page.locator("#pass:invalid").count() == 1
    login("operator", operator_password)
    assert page.evaluate("db.templates.length") == 65
    page.evaluate("db.templates.forEach(validateTemplate)")
    click("favorite", "3")
    click("favorites")
    assert page.locator(".card").count() == 1
    click("fill", "3")
    page.fill("[name=applicant]", "Заявитель для проверки")
    page.fill("[name=v0]", "Пример адреса")
    click("row", "1")
    for i, value in enumerate(["Пример 1", "01.01.2000", "Сын", "Пример 2", "02.02.2002", "Дочь"]):
        page.locator("tbody input").nth(i).fill(value)
    page.fill("[name=v2]", "3")
    page.check('[name=signature][value=online]')
    click("inspect")
    assert page.locator("dialog .online-mark").count() == 1
    assert "Пример 2" in page.locator("dialog").inner_text()
    assert page.evaluate("db.records.length") == 0
    click("close")
    page.reload()
    page.wait_for_selector("#login")
    login("operator", operator_password)
    click("drafts")
    click("resume")
    assert page.locator("tbody input").nth(3).input_value() == "Пример 2"

    # Конфликт правок одного черновика не должен уничтожить первую версию.
    other = page.context.new_page()
    other.goto(root)
    other.fill('#login [name=login]', 'operator')
    other.fill('#pass', operator_password)
    other.click('#login [type=submit]')
    other.click('[data-action=drafts]')
    other.click('[data-action=resume]')
    page.fill("[name=v0]", "Первая версия")
    other.fill("[name=v0]", "Вторая версия")
    assert set(page.evaluate("drafts().map(d=>d.values[0])")) == {"Первая версия", "Вторая версия"}
    other.close()
    click("inspect")
    click("submit-issue")
    page.wait_for_selector("#preview")
    assert page.evaluate("db.records.length===1 && drafts().length===1")
    assert page.locator("#preview .online-mark").count() == 1
    assert page.locator("#preview .paper-qr svg").count() == 1
    click("verify-record")
    page.wait_for_selector("dialog .valid")
    click("close")
    assert "Первая версия" in page.locator("#preview .paper").inner_text()
    click("repeat")
    assert page.is_checked('[name=signature][value=paper]')
    page.click("#issue [type=submit]")
    page.wait_for_selector("dialog[open]")
    assert page.evaluate("db.records.length") == 1
    click("confirm")
    page.wait_for_selector("#preview")
    assert page.evaluate("new Set(db.records.map(r=>r.id)).size") == 2
    click("nav", "issue")
    click("today")
    assert page.locator("#archive .record").count() == 2
    click("portal-table")
    assert page.locator("#archive tbody tr").count() == 2
    click("portal-cards")
    for action, suffix in [("export", "json"), ("csv", "csv")]:
        with page.expect_download() as download:
            click(action)
        target = Path(directory) / ("export." + suffix)
        download.value.save_as(target)
        assert "Заявитель для проверки" in target.read_text(encoding="utf-8-sig")
    click("exit")
    login("admin", admin_password)
    assert page.locator("nav [data-id=drafts]").count() == 0
    assert page.locator(".days button:last-child strong").inner_text() == "2"
    page.click(".days button:last-child")
    assert page.locator("#archive .record").count() == 2
    click("portal-table")
    assert page.locator("#archive tbody tr").count() == 2
    click("portal-cards")
    page.evaluate("lastActive=Date.now()-960000; checkActivity()")
    page.wait_for_selector("#login")
    assert not errors, errors


if __name__ == "__main__":
    operator = os.getenv("MFC_OPERATOR_PASSWORD") or getpass("Пароль сотрудника: ")
    admin = os.getenv("MFC_ADMIN_PASSWORD") or getpass("Пароль администратора: ")
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            check(browser.new_context(locale="ru-RU").new_page(), operator, admin, tmp)
        finally:
            browser.close()
    print("Проверка релиза пройдена.")
