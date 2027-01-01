"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Menu, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { errorMessage, request } from "@/lib/account";
import { Brand } from "./brand";
import { GlassDock, sections, shortcuts } from "./glass-dock";
import { DropSwitch } from "./drop-switch";
import { PracticeIsland } from "./practice-island";

type Panel = "menu" | "search" | "practice" | null;

function useHighlight(root: RefObject<HTMLElement | null>) {
  const [tilt, setTilt] = useState(false);
  const [note, setNote] = useState("");
  const move = useCallback(
    (x: number, y: number) => {
      const percent = (n: number) => Math.min(95, Math.max(5, n)) + "%";
      root.current?.style.setProperty("--light-x", percent(x));
      root.current?.style.setProperty("--light-y", percent(y));
    },
    [root],
  );
  async function enable(value: boolean) {
    setNote("");
    if (!value) {
      setTilt(false);
      move(30, 8);
      return;
    }
    const sensor =
      window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
        requestPermission?: () => Promise<string>;
      };
    try {
      if (
        !sensor ||
        !window.isSecureContext ||
        (sensor.requestPermission &&
          (await sensor.requestPermission()) !== "granted")
      ) {
        setNote(
          "Tilt unavailable. Move your pointer over the tabs for a highlight.",
        );
        return;
      }
      setTilt(true);
    } catch {
      setNote("Tilt permission unavailable. Pointer tracking is still on.");
    }
  }
  useEffect(() => {
    if (!tilt) return;
    let frame = 0;
    let base: number | undefined;
    const timeout = setTimeout(() => {
      setTilt(false);
      setNote("No tilt data received. Pointer tracking is still on.");
    }, 4000);
    function orient(e: DeviceOrientationEvent) {
      if (e.gamma === null || e.beta === null) return;
      clearTimeout(timeout);
      base ??= e.beta;
      const x = e.gamma * 2.1;
      const y = (e.beta - base) * 2.1;
      const angle = ((window.screen.orientation?.angle ?? 0) * Math.PI) / 180;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        move(
          50 + x * Math.cos(angle) + y * Math.sin(angle),
          22 + y * Math.cos(angle) - x * Math.sin(angle),
        ),
      );
    }
    window.addEventListener("deviceorientation", orient);
    return () => {
      window.removeEventListener("deviceorientation", orient);
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
    };
  }, [tilt, move]);
  return { tilt, enable, note, move };
}

function Toolbar({ active }: { active: number }) {
  const root = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLButtonElement>(null);
  const practice = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [email, setEmail] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const light = useHighlight(root);
  const showPractice = useCallback((on: boolean) => {
    setPanel((prev) => (on ? "practice" : prev === "practice" ? null : prev));
  }, []);
  useEffect(() => {
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) setPanel(null);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape" && panel) {
        e.preventDefault();
        ({ search, menu, practice })[panel].current?.focus({
          preventScroll: true,
        });
        setPanel(null);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (panel === "search") search.current?.focus();
        setPanel(panel === "search" ? null : "search");
      }
    }
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [panel]);
  async function logout() {
    setLeaving(true);
    try {
      await request("/auth/logout", "POST");
      window.location.replace("/");
    } catch (err) {
      setLeaving(false);
      setError(errorMessage(err));
    }
  }
  return (
    <header
      className="workspace flight-bar"
      ref={root}
      onPointerMove={(e) => {
        if (light.tilt || e.pointerType === "touch") return;
        const box = e.currentTarget.getBoundingClientRect();
        light.move(
          ((e.clientX - box.left) * 100) / box.width,
          ((e.clientY - box.top) * 100) / box.height,
        );
      }}
      onClick={(e) => {
        if ((e.target as Element).closest("a")) setPanel(null);
      }}
    >
      <div className="header-haze" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="flight-inner">
        <Brand href="/dashboard" />
        <GlassDock
          active={active}
          open={panel === "search"}
          trigger={search}
          toggle={(value) => setPanel(value ? "search" : null)}
        />
        <div className="flight-tools">
          <PracticeIsland
            open={panel === "practice"}
            trigger={practice}
            toggle={showPractice}
            setEmail={setEmail}
          />
          <button
            ref={menu}
            type="button"
            aria-controls="workspace-links"
            className="menu-trigger"
            aria-label={
              panel === "menu" ? "Close navigation" : "Open navigation"
            }
            aria-expanded={panel === "menu"}
            onClick={() => setPanel(panel === "menu" ? null : "menu")}
          >
            {panel === "menu" ? <X size={19} /> : <Menu size={19} />}
          </button>
          <nav
            id="workspace-links"
            aria-label="Quick links"
            className="flight-popup"
            inert={panel !== "menu"}
            data-open={panel === "menu"}
          >
            <p className="section-kicker">Quick links</p>
            {shortcuts.map(([href, label, Icon]) => (
              <Link key={href} href={href}>
                <Icon />
                {label}
              </Link>
            ))}
            <div className="tilt-setting">
              <DropSwitch
                label="Tilt highlights"
                checked={light.tilt}
                change={light.enable}
              />
              {light.note && <p role="status">{light.note}</p>}
            </div>
            {email && (
              <p className="truncate" title={email}>
                {email}
              </p>
            )}
            <button disabled={leaving} onClick={logout}>
              <LogOut />
              Sign out
            </button>
            {error && <p role="alert">{error}</p>}
          </nav>
        </div>
      </div>
    </header>
  );
}

export function WorkspaceNavigation() {
  const path = usePathname();
  const active = sections.findIndex(([href]) => href === path);
  return active < 0 ? null : <Toolbar active={active} />;
}
