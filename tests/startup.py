"""Time a fresh search process with an isolated profile and the bundle's real index worker."""
import argparse
import json
import os
import statistics
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HARNESS = """
const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const started = Number(process.env.STARTUP_EPOCH_MS)
app.on('browser-window-created', (_, win) => {
  win.webContents.once('dom-ready', async () => {
    const ready = await win.webContents.executeJavaScript(`new Promise(resolve => {
      const times = {}
      const check = () => {
        if (document.querySelector('#query')?.onsubmit && !times.controls) times.controls = Date.now()
        if (document.querySelector('#status')?.textContent.includes('已索引')) {
          times.index = Date.now()
          resolve(times)
        } else setTimeout(check, 5)
      }
      check()
    })`)
    fs.writeFileSync(path.join(process.env.MAILPILOT_HOME, 'times.json'),
      JSON.stringify({ controls: ready.controls - started, index: ready.index - started }))
    win.close()
  })
})
require(path.join(process.env.STARTUP_BUNDLE, 'Desktop/main.cjs'))
"""

def measure(bundles, repeats):
    results = {name: [] for name in bundles}
    with tempfile.TemporaryDirectory(dir=ROOT/'.build', ignore_cleanup_errors=True) as tmp:
        harness = Path(tmp)/'harness'
        harness.mkdir()
        (harness/'package.json').write_text('{"name":"startup-test","main":"main.cjs"}')
        (harness/'main.cjs').write_text(HARNESS, encoding='utf-8')
        for run in range(repeats):
            order = list(bundles) if run % 2 == 0 else list(reversed(bundles))
            for name in order:
                bundle = bundles[name]
                profile = Path(tmp)/f'{name}-{run}'
                profile.mkdir()
                (profile/'settings.json').write_text('{"autoRefresh":false,"searchLayout":"window"}')
                env = os.environ | {'MAILPILOT_HOME': str(profile), 'MAILPILOT_SOURCE': 'classic',
                                    'STARTUP_BUNDLE': str(bundle), 'STARTUP_EPOCH_MS': str(time.time_ns()//1_000_000)}
                subprocess.run([bundle/'Browser/electron.exe', harness], env=env, timeout=25, check=True)
                results[name].append(json.loads((profile/'times.json').read_text()))
    print(json.dumps({name: {'ms': samples, 'median': {k: statistics.median(v[k] for v in samples)
                                                       for k in samples[0]}} for name,samples in results.items()}), flush=True)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('bundle', type=Path)
    parser.add_argument('repeats', type=int, nargs='?', default=7)
    parser.add_argument('--compare', type=Path, help='Alternate runs against another bundle on the same machine')
    args = parser.parse_args()
    bundles = {'baseline': args.compare.resolve()} if args.compare else {}
    bundles['current'] = args.bundle.resolve()
    measure(bundles, args.repeats)
