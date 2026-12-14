"""Run with python qa/weather.py output_dir against the development server on 5188."""
import os
import pathlib
import shutil
import sys
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
url = "http://127.0.0.1:5188"
exe = os.getenv("CHROMIUM") or shutil.which("chromium")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=exe, args=["--disable-webgl", "--disable-webgpu"])
    page = browser.new_page()
    page.goto(url)
    page.get_by_text("3D preview unavailable").wait_for(timeout=30000)
    page.get_by_role("alert").screenshot(path=out / "fallback.png")
    browser.close()

    browser = pw.chromium.launch(executable_path=exe, args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
    page = browser.new_page(viewport={"width": 1380, "height": 780})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.wait_for_function("window.__vcStudio?.isReady()", timeout=150000)
    page.evaluate("window.__vcStudio.setPostFX(false)")
    page.get_by_role("tab", name="Building", exact=True).click()
    page.get_by_role("combobox", name="Weathering", exact=True).select_option(label="40%")
    page.get_by_role("button",name="Generate",exact=True).click()
    page.evaluate("window.__vcStudio.setCamera([6,7,28],[0,5.5,3])")
    weather = page.get_by_role("combobox", name="Weather", exact=True)
    time = page.get_by_role("combobox", name="Time of day", exact=True)
    for i,(condition,period) in enumerate([
        ("Clear","Morning"), ("Overcast","Morning"), ("Fog","Morning"),
        ("Fog","Golden hour"), ("Clear","Evening"), ("Rain","Evening"), ("Snow","Morning")
    ]):
        weather.select_option(label=condition)
        time.select_option(label=period)
        page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
        assert weather.input_value()==condition.lower()
        assert time.locator("option:checked").inner_text()==period
        page.locator(".viewport-pane").last.screenshot(path=out/f"{i}.jpg",quality=90)
        print(condition, period, flush=True)
    browser.close()
    assert not errors, errors
