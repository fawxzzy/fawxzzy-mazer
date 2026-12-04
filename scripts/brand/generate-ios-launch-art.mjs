// Generates public/splash/ios-*.png: a flat panel of the brand background (#02080f, the same colour as the boot
// splash, the page and manifest background_color) at each device's pixel size. Deterministic; `--check` compares
// against the checked-in files. `--tags` prints the <link> block pasted into index.html.
//
// Why flat and not the icon (2026-12-03, Zac: "a loading screen with the image but no words, then it flickers and I see
// a new one with the words and the icon moved"): a launch image holding the icon cannot hand over to the HTML boot
// splash without a visible change. iOS draws the launch image over the WHOLE screen and centres the icon on it, while
// the home-screen web view sits below the status bar, so the splash's centred icon lands lower than the launch image's;
// and the page's first paint is an opaque dark cover whose icon only fades in after LOADER_SHOW_DELAY_MS, so the launch
// icon vanished for a beat before the splash icon (now with the MAZER word) faded in. A flat panel in the page colour
// hands over to the splash's first paint with nothing to compare, and the icon then appears once, in its final place.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  IOS_LAUNCH_ART_BACKGROUND,
  IOS_LAUNCH_ART_DEVICES,
  IOS_LAUNCH_ART_DIR,
  launchArtFileName,
  launchArtLinkTag,
  launchArtPixels
} from './ios-launch-art-devices.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const render = async (device) => {
  const { width, height } = launchArtPixels(device);
  return sharp({ create: { width, height, channels: 3, background: IOS_LAUNCH_ART_BACKGROUND } })
    .png({ palette: true, colours: 2, effort: 10, compressionLevel: 9, adaptiveFiltering: false })
    .toBuffer();
};

const main = async () => {
  const args = new Set(process.argv.slice(2));
  if (args.has('--tags')) {
    console.log(IOS_LAUNCH_ART_DEVICES.map(launchArtLinkTag).join('\n'));
    return;
  }
  const stale = [];
  for (const device of IOS_LAUNCH_ART_DEVICES) {
    const relative = `${IOS_LAUNCH_ART_DIR}/${launchArtFileName(device)}`;
    const payload = await render(device);
    const target = resolve(REPO_ROOT, relative);
    if (args.has('--check')) {
      const actual = await readFile(target).catch(() => null);
      if (!actual || !actual.equals(payload)) stale.push(relative);
    } else {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, payload);
      console.log(`${relative} ${payload.length} bytes`);
    }
  }
  if (stale.length > 0) throw new Error(`Launch art is stale or missing: ${stale.join(', ')}`);
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
