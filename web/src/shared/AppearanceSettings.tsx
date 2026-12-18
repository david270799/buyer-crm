import { useState } from "react";

import { Seg, Switch } from "../components/ui";
import { isAndroidApp } from "../lib/androidApp";
import {
  saveMotion,
  savedMotion,
  saveSkin,
  savedSkin,
  savedThemeMode,
  saveThemeMode,
  type Skin,
  SKINS,
  type ThemeMode,
} from "../lib/skin";

const MODES: { value: ThemeMode; label: string }[] = [
  // In the Android app «auto» follows the phone's own theme.
  { value: "auto", label: isAndroidApp() ? "Системная" : "Telegram" },
  { value: "light", label: "Светлая" },
  { value: "dark", label: "Тёмная" },
];

/** «Оформление»: light/dark and the look. Each person picks for themselves —
 * stored on their phone only (localStorage), never synced. */
export function AppearanceSettings() {
  const [skin, setSkin] = useState<Skin>(savedSkin());
  const [mode, setMode] = useState<ThemeMode>(savedThemeMode());
  const [motion, setMotion] = useState(savedMotion());
  return (
    <div className="card pad stack">
      <h3>Оформление</h3>
      <Seg
        label="Тема"
        value={mode}
        options={MODES}
        onChange={(value) => {
          saveThemeMode(value);
          setMode(value);
        }}
      />
      <div className="skin-grid">
        {SKINS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`skin-option ${skin === s.id ? "active" : ""}`}
            onClick={() => {
              saveSkin(s.id);
              setSkin(s.id);
            }}
          >
            <span className="skin-swatch">
              {s.swatch.map((c, i) => (
                <i key={i} style={{ background: c }} />
              ))}
            </span>
            <b>{s.label}</b>
          </button>
        ))}
      </div>
      <Switch
        label="Анимации"
        checked={motion}
        onChange={(on) => {
          saveMotion(on);
          setMotion(on);
        }}
      />
    </div>
  );
}
