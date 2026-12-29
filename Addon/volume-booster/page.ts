// Until the panel asks for another volume, the sound of the page is not touched.

type Media = HTMLMediaElement;

let level = 100;
let sound: AudioContext | null = null;
const gains = new Map<Media, GainNode>();

/** Engines answer with silence for the sound of another server that doesn't allow it, and for protected films. */
function isClosed(media: Media): boolean {
  if (media.mediaKeys) return true;
  const url = media.currentSrc || media.src;
  if (!url || /^(blob|data):/.test(url) || media.crossOrigin !== null) return false;
  return new URL(url, location.href).origin !== location.origin;
}

async function running(): Promise<boolean> {
  sound ??= new AudioContext();
  // Before the first click in a page this waits for one, and sound that goes through it would stop.
  if (sound.state !== "running") await Promise.race([sound.resume(), new Promise((done) => setTimeout(done, 400))]);
  return sound.state === "running";
}

async function apply(media: Media): Promise<string> {
  const gain = gains.get(media);
  if (gain) {
    gain.gain.value = level / 100;
    return "";
  }
  if (level <= 100) {
    media.volume = level / 100;
    return "";
  }
  if (isClosed(media)) {
    media.volume = 1;
    return "This site doesn’t let its sound be louder than 100 %.";
  }
  if (!(await running())) return "Click anywhere in the page once, then try again.";
  try {
    const source = sound!.createMediaElementSource(media);
    const louder = sound!.createGain();
    // Keeps loud moments from crackling.
    const limit = new DynamicsCompressorNode(sound!, { threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
    source.connect(louder).connect(limit).connect(sound!.destination);
    media.volume = 1;
    louder.gain.value = level / 100;
    gains.set(media, louder);
    return "";
  } catch {
    return "The site already works on this sound itself.";
  }
}

function all(): Media[] {
  const found = [...document.querySelectorAll<Media>("video, audio")];
  // The ones that play first: they decide what the panel says.
  return found.sort((a, b) => Number(a.paused) - Number(b.paused));
}

function follow(e: Event): void {
  if (level === 100) return;
  if (e.target instanceof HTMLMediaElement) void apply(e.target);
}

xgn.onMessage(async (message: { do: string; level?: number }) => {
  if (message.do === "set" && typeof message.level === "number") {
    level = Math.min(600, Math.max(0, message.level));
    // Videos that start later get it too.
    document.addEventListener("play", follow, true);
    const problems = await Promise.all(all().map(apply));
    return { level, media: problems.length, problem: problems[0] ?? "" };
  }
  return { level, media: all().length, problem: "" };
});
