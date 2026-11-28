import { useEffect, useState } from "react";
import { audio } from "../lib/audio";

export function useSound() {
  const [muted, setMuted] = useState(audio.muted);
  useEffect(() => audio.subscribe(setMuted), []);
  return { muted, toggle: () => { audio.unlock(); audio.setMuted(!audio.muted); }, play: audio.play.bind(audio) };
}
