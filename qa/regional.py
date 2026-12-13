"""Run with python qa/regional.py output_dir after npm run dev. Requires Playwright and Chromium."""

import base64, os, sys, pathlib, shutil
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
        args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    p = b.new_page(viewport={"width": 1100, "height": 620})
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on(
        "console",
        lambda m: print(m.text[:200], flush=True) if m.type == "error" else None,
    )
    p.on("requestfailed", lambda req: print(req.url, req.failure, flush=True))
    p.set_default_timeout(150000)
    p.goto("http://127.0.0.1:5188")
    p.wait_for_function("window.__vcStudio?.isReady()", timeout=120000)
    p.evaluate("window.__vcStudio.setPostFX(false)")
    p.add_style_tag(
        content=".viewport-header,.contact-wrap,.bottom-dock{visibility:hidden!important}"
    )

    p.evaluate("""() => {
      window.__vcStudio.selectLighting('mood-c');
      const panel=document.querySelector('section[aria-label="Procedural building controls"]');
      const neon=panel.querySelector('[aria-label="Neon"]');
      neon.value='Regional';
      neon.dispatchEvent(new Event('change',{bubbles:true}));
    }""")
    if os.getenv("RANDOM_NEON"):
        p.get_by_label("Random colors").check()
    buildings = p.locator(
        "select:has(option:text-is('Apartment')) option"
    ).all_text_contents()
    for city in ["Paris", "SoHo", "Tokyo"]:
        for index, building in enumerate(buildings):
            data = p.evaluate(
                """async ([city,building])=>{
              const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
              const panel=document.querySelector('section[aria-label="Procedural building controls"]');
              const [type,region]=panel.querySelectorAll('select');
              for(const [el,val] of [[region,city],[type,building]]){
                el.value=[...el.options].find(o=>o.textContent.includes(val)).value;
                el.dispatchEvent(new Event('change',{bubbles:true}));
                await Promise.resolve();
              }
              await tick();
              [...panel.querySelectorAll('button')].find(el=>el.textContent==='Generate').click();
              await tick();
              const reroll=[...panel.querySelectorAll('button')].find(el=>el.textContent.includes('Reroll colors'));
              if(reroll){
                const before=reroll.innerHTML;
                reroll.click();
                await tick();
                if(before===reroll.innerHTML)throw Error("Palette unchanged");
              }
              const floors=+panel.querySelector('input[type=number]').value;
              const short=floors===1;
              if(short!==["Single-story shop","Warehouse","Market hall"].includes(building)) throw Error("Unexpected floor count: "+building);
              window.__vcStudio.setCamera(short?[6,5,24]:[7,6,31],short?[0,3.2,3]:[0,5.5,3]);
              await tick();await tick();
              return [...document.querySelectorAll('canvas')].at(-1).toDataURL('image/jpeg',0.92);
            }""",
                [city, building],
            )
            (out / f"{index}-{city}.jpg").write_bytes(
                base64.b64decode(data.split(",")[1])
            )
            print(city, building, flush=True)
    b.close()
    if errors:
        raise RuntimeError(errors)
