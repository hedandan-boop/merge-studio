"use client";

import { ApiKeySetting } from "@/components/ApiKeySetting";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { useMergeStudio } from "./context";
import { getChainKindLabel } from "./helpers";
import { RuntimeActivityPanel } from "./RuntimeActivityPanel";

const API_KEY_STORAGE = "design-ref-studio-davinci-apikey";

const NAVS = [
  { href: "/merge-studio/theme", label: "主题配置", icon: "🎨" },
  { href: "/merge-studio/link", label: "链路规划", icon: "🔗" },
  { href: "/merge-studio/sketch", label: "草图调整", icon: "✏️" },
  { href: "/merge-studio/refine", label: "细化模块", icon: "✨" },
];

export function MergeStudioShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { project } = useMergeStudio();
  const [hasApiKey, setHasApiKey] = useState<boolean | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setHasApiKey(!!localStorage.getItem(API_KEY_STORAGE)?.trim());
  }, []);

  if (hasApiKey === false) {
    return (
      <main className="flex min-h-screen items-center justify-center" style={{ background: "var(--paper)" }}>
        <div
          className="w-full max-w-sm animate-fade-in-up text-center"
          style={{
            background: "var(--surface-raised)",
            borderRadius: "var(--radius-xl)",
            padding: "40px 32px",
            boxShadow: "0 4px 24px -6px hsl(var(--shadow-color) / 0.12)",
          }}
        >
          <img src="/app-icon.png" alt="合成物设计平台" style={{ width: 56, height: 56, borderRadius: 12, margin: "0 auto 16px" }} />
          <h1 className="font-display text-xl font-bold" style={{ color: "var(--ink)" }}>合成物设计平台</h1>
          <p className="mt-2 text-sm" style={{ color: "var(--mute)" }}>请先登录 DaVinci API Key 以使用平台功能</p>
          <div className="mt-6">
            <ApiKeySetting inline onStatusChange={(has) => setHasApiKey(has)} />
          </div>
          <p className="mt-4 text-xs" style={{ color: "var(--mute)" }}>
            API Key 仅保存在当前浏览器本地，不会上传至任何服务器。
          </p>
        </div>
      </main>
    );
  }

  if (hasApiKey === null) return null;

  return (
    <main className="min-h-screen" style={{ background: "var(--paper)" }}>
      <div className="mx-auto flex max-w-[1960px] gap-5 px-5 py-5">
        <aside
          className="sticky top-0 h-[calc(100vh-2.5rem)] w-full max-w-[260px] shrink-0 overflow-y-auto"
          style={{
            background: "var(--surface-raised)",
            borderRadius: "var(--radius-xl)",
            boxShadow: "0 2px 12px -3px hsl(var(--shadow-color) / 0.08)",
            padding: "24px 14px",
            display: "flex",
            flexDirection: "column",
            gap: "24px",
          }}
        >
          {/* Logo area */}
          <div className="flex items-center gap-3 px-2">
            <img
              src="/app-icon.png"
              alt="合成物设计平台"
              style={{
                width: 40,
                height: 40,
                borderRadius: "var(--radius-md)",
                boxShadow: "0 2px 8px -2px hsl(var(--shadow-color) / 0.15)",
              }}
            />
            <div>
              <h1
                className="font-display text-base font-bold leading-tight"
                style={{ color: "var(--ink)" }}
              >
                合成物设计
              </h1>
              <p className="text-[10px] font-semibold" style={{ color: "var(--mute)" }}>
                Merge Studio
              </p>
            </div>
          </div>

          {/* Navigation */}
          <nav className="stagger-children space-y-1.5 px-1">
            {NAVS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "11px 14px",
                    borderRadius: "var(--radius-md)",
                    background: active ? "var(--accent)" : "transparent",
                    color: active ? "#fff" : "var(--ink-secondary)",
                    fontWeight: active ? 700 : 500,
                    fontSize: "13px",
                    transition: "all 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
                    boxShadow: active
                      ? "0 4px 12px -2px hsl(var(--shadow-color) / 0.2)"
                      : "none",
                    transform: active ? "scale(1)" : "scale(1)",
                  }}
                  onMouseEnter={(e) => {
                    if (!active) {
                      const el = e.currentTarget as HTMLElement;
                      el.style.background = "var(--accent-subtle)";
                      el.style.color = "var(--accent)";
                      el.style.transform = "translateX(2px)";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!active) {
                      const el = e.currentTarget as HTMLElement;
                      el.style.background = "transparent";
                      el.style.color = "var(--ink-secondary)";
                      el.style.transform = "scale(1)";
                    }
                  }}
                >
                  <span
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: "var(--radius-sm)",
                      background: active ? "rgba(255,255,255,0.2)" : "var(--surface)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "14px",
                      transition: "background 0.2s",
                    }}
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div style={{ height: "1px", background: "var(--border)", margin: "0 12px" }} />

          {/* Chain list */}
          <section className="flex-1 space-y-2 px-1">
            <p
              className="px-2 text-[10px] font-bold uppercase tracking-widest"
              style={{ color: "var(--mute)" }}
            >
              当前链条
            </p>
            <div className="stagger-children space-y-1.5">
              {project.chains.map((chain) => (
                <div
                  key={chain.id}
                  style={{
                    padding: "10px 12px",
                    borderRadius: "var(--radius-md)",
                    background: "var(--surface)",
                    transition: "background 0.15s",
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLElement).style.background = "var(--accent-subtle)";
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLElement).style.background = "var(--surface)";
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
                      {chain.name}
                    </p>
                    <span
                      className="text-[10px] font-bold"
                      style={{
                        color: "var(--accent)",
                        background: "var(--accent-subtle)",
                        padding: "2px 8px",
                        borderRadius: "var(--radius-full)",
                      }}
                    >
                      {chain.itemCount}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px]" style={{ color: "var(--mute)" }}>
                    {getChainKindLabel(chain.kind)} · {chain.variants.length} 版
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* API Key at bottom */}
          <div className="px-2">
            <ApiKeySetting />
          </div>
        </aside>

        <section className="page-content min-w-0 flex-1 space-y-5">{children}</section>
        <RuntimeActivityPanel />
      </div>
    </main>
  );
}
