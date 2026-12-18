import { createContext, useContext, useState, useEffect, useRef, ReactNode, useCallback } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { settingsApi } from "@/api/settings";

interface ThemeColors {
  background: string;
  foreground: string;
  primary: string;
  primary_foreground: string;
  card: string;
  border: string;
  accent: string;
  success: string;
  destructive: string;
}

interface ThemeFonts {
  display: string;
  mono: string;
}

interface ThemeUI {
  radius: string;
  touch_target: string;
  /** "light" or "dark" - picks the formula for shades derived from the
   * background (secondary/muted/sidebar surfaces). Defaults to "dark". */
  mode?: string;
}

interface ThemeConfig {
  colors: ThemeColors;
  fonts: ThemeFonts;
  ui: ThemeUI;
}

export interface ThemeMeta {
  id: string;
  name: string;
  file: string;
}

const AVAILABLE_THEMES: ThemeMeta[] = [
  { id: "theme1", name: "Amber Dark", file: "/themes/theme1.toml" },
  { id: "theme2", name: "Arctic Blue", file: "/themes/theme2.toml" },
  { id: "theme3", name: "Espresso", file: "/themes/theme3.toml" },
  { id: "catppuccin-mocha", name: "Catppuccin Mocha", file: "/themes/catppuccin-mocha.toml" },
  { id: "everforest", name: "Everforest", file: "/themes/everforest.toml" },
  { id: "onedark", name: "One Dark", file: "/themes/onedark.toml" },
  { id: "gruvbox", name: "Gruvbox", file: "/themes/gruvbox.toml" },
  { id: "nord", name: "Nord", file: "/themes/nord.toml" },
  { id: "catppuccin-latte", name: "Catppuccin Latte", file: "/themes/catppuccin-latte.toml" },
  { id: "everforest-light", name: "Everforest Light", file: "/themes/everforest-light.toml" },
  { id: "onelight", name: "One Light", file: "/themes/onelight.toml" },
  { id: "gruvbox-light", name: "Gruvbox Light", file: "/themes/gruvbox-light.toml" },
  { id: "nord-light", name: "Nord Light", file: "/themes/nord-light.toml" },
];

const FONT_URLS: Record<string, string> = {
  "Space Grotesk": "Space+Grotesk:wght@400;500;600;700",
  "JetBrains Mono": "JetBrains+Mono:wght@400;500;600;700",
  "Inter": "Inter:wght@400;500;600;700",
  "Fira Code": "Fira+Code:wght@400;500;600;700",
  "DM Sans": "DM+Sans:wght@400;500;600;700",
  "IBM Plex Mono": "IBM+Plex+Mono:wght@400;500;600;700",
};

interface ThemeContextType {
  currentTheme: string;
  themes: ThemeMeta[];
  setTheme: (id: string) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  currentTheme: "theme1",
  themes: AVAILABLE_THEMES,
  setTheme: () => {},
});

export const useTheme = () => useContext(ThemeContext);

function parseSimpleToml(text: string): ThemeConfig {
  const config: any = { colors: {}, fonts: {}, ui: {} };
  let currentSection = "";

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const sectionMatch = trimmed.match(/^\[(\w+)]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1];
      continue;
    }

    const kvMatch = trimmed.match(/^(\w+)\s*=\s*"(.+)"$/);
    if (kvMatch && currentSection) {
      config[currentSection][kvMatch[1]] = kvMatch[2];
    }
  }

  return config as ThemeConfig;
}

function applyTheme(config: ThemeConfig) {
  const root = document.documentElement;
  const c = config.colors;

  // Core colors
  root.style.setProperty("--background", c.background);
  root.style.setProperty("--foreground", c.foreground);
  root.style.setProperty("--card", c.card);
  root.style.setProperty("--card-foreground", c.foreground);
  root.style.setProperty("--popover", c.card);
  root.style.setProperty("--popover-foreground", c.foreground);
  root.style.setProperty("--primary", c.primary);
  root.style.setProperty("--primary-foreground", c.primary_foreground);
  root.style.setProperty("--accent", c.accent);
  root.style.setProperty("--accent-foreground", c.primary_foreground);
  root.style.setProperty("--border", c.border);
  root.style.setProperty("--input", c.border);
  root.style.setProperty("--ring", c.primary);
  root.style.setProperty("--destructive", c.destructive);
  root.style.setProperty("--success", c.success);

  // Derived colors - the formulas below assume a dark background (shades
  // get progressively lighter than it); a light theme needs the opposite
  // direction (shades get progressively darker than the near-white
  // background), or e.g. its sidebar would render near-black. See
  // ThemeUI.mode ("light"/"dark", defaults to "dark").
  const bgParts = c.background.split(" ");
  const h = bgParts[0];
  const s = parseInt(bgParts[1]);
  const isLight = config.ui.mode === "light";

  if (isLight) {
    root.style.setProperty("--secondary", `${h} ${s}% 90%`);
    root.style.setProperty("--secondary-foreground", c.foreground);
    root.style.setProperty("--muted", `${h} ${s}% 92%`);
    root.style.setProperty("--muted-foreground", `${h} ${Math.max(s - 4, 0)}% 40%`);

    // Sidebar
    root.style.setProperty("--sidebar-background", `${h} ${s}% 97%`);
    root.style.setProperty("--sidebar-foreground", c.foreground);
    root.style.setProperty("--sidebar-primary", c.primary);
    root.style.setProperty("--sidebar-primary-foreground", c.primary_foreground);
    root.style.setProperty("--sidebar-accent", `${h} ${s}% 90%`);
    root.style.setProperty("--sidebar-accent-foreground", c.foreground);
    root.style.setProperty("--sidebar-border", `${h} ${s}% 88%`);
    root.style.setProperty("--sidebar-ring", c.primary);
  } else {
    root.style.setProperty("--secondary", `${h} ${s}% 18%`);
    root.style.setProperty("--secondary-foreground", c.foreground);
    root.style.setProperty("--muted", `${h} ${s}% 16%`);
    root.style.setProperty("--muted-foreground", `${h} ${Math.max(s - 4, 0)}% 55%`);

    // Sidebar
    root.style.setProperty("--sidebar-background", `${h} ${s}% 8%`);
    root.style.setProperty("--sidebar-foreground", c.foreground);
    root.style.setProperty("--sidebar-primary", c.primary);
    root.style.setProperty("--sidebar-primary-foreground", c.primary_foreground);
    root.style.setProperty("--sidebar-accent", `${h} ${s}% 14%`);
    root.style.setProperty("--sidebar-accent-foreground", c.foreground);
    root.style.setProperty("--sidebar-border", `${h} ${s}% 16%`);
    root.style.setProperty("--sidebar-ring", c.primary);
  }

  // UI
  root.style.setProperty("--radius", config.ui.radius);

  // Fonts
  root.style.setProperty("--font-display", `'${config.fonts.display}', sans-serif`);
  root.style.setProperty("--font-mono", `'${config.fonts.mono}', monospace`);

  // Glow/shadow derived from primary
  const primaryParts = c.primary.split(" ");
  root.style.setProperty("--shadow-glow", `0 0 20px hsl(${primaryParts[0]} ${primaryParts[1]} ${primaryParts[2]} / 0.15)`);
  root.style.setProperty("--gradient-primary", `linear-gradient(135deg, hsl(${c.primary}), hsl(${c.accent}))`);

  // Load fonts
  loadFonts([config.fonts.display, config.fonts.mono]);
}

function loadFonts(fontNames: string[]) {
  const id = "theme-fonts";
  let link = document.getElementById(id) as HTMLLinkElement | null;
  const families = fontNames
    .map((f) => FONT_URLS[f])
    .filter(Boolean)
    .join("&family=");

  const href = `https://fonts.googleapis.com/css2?family=${families}&display=swap`;

  if (link) {
    link.href = href;
  } else {
    link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Theme is per-cashier, stored server-side. The localStorage value is only
  // a "last known" fallback so the login screen (nobody logged in yet) and
  // the first paint after a refresh don't flash an arbitrary default -
  // whoever is actually logged in always gets their own theme fetched below,
  // which overrides this.
  const [currentTheme, setCurrentTheme] = useState(
    () => localStorage.getItem("minimalpos-theme") || "theme1"
  );
  const { token, user } = useAuth();
  const lastLoadedFor = useRef<number | null | undefined>(undefined);

  const loadTheme = useCallback(async (id: string) => {
    const meta = AVAILABLE_THEMES.find((t) => t.id === id);
    if (!meta) return;

    try {
      const res = await fetch(meta.file);
      const text = await res.text();
      const config = parseSimpleToml(text);
      applyTheme(config);
    } catch (e) {
      console.error("Failed to load theme:", e);
    }
  }, []);

  useEffect(() => {
    loadTheme(currentTheme);
  }, [currentTheme, loadTheme]);

  // Whenever the logged-in identity changes (including logging out), fetch
  // that identity's own saved theme from the server rather than keep
  // whatever the previous cashier on this terminal had showing.
  useEffect(() => {
    const userId = user?.id ?? null;
    if (lastLoadedFor.current === userId) return;
    lastLoadedFor.current = userId;
    if (!token || !userId) return;
    settingsApi.getTheme()
      .then((res) => {
        if (res.theme_id) setCurrentTheme(res.theme_id);
      })
      .catch((e) => console.error("Failed to load user theme:", e));
  }, [token, user?.id]);

  const setTheme = (id: string) => {
    setCurrentTheme(id);
    localStorage.setItem("minimalpos-theme", id);
    if (token) settingsApi.setTheme(id).catch((e) => console.error("Failed to save theme:", e));
  };

  return (
    <ThemeContext.Provider value={{ currentTheme, themes: AVAILABLE_THEMES, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
