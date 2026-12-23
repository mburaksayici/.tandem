import type { AgentKind } from "@shared/types";
import { useId } from "react";
import { agentOf } from "./agents";

/** The brand mark of each agent, drawn in its own colours (OpenCode in the text colour, like its brand). */
export function AgentIcon({ agent, size = 16 }: { agent: AgentKind; size?: number }) {
  const gradient = useId();
  const common = { width: size, height: size, "aria-hidden": true, style: { flex: "none" } } as const;
  switch (agent) {
    case "claude":
      return (
        <svg {...common} viewBox="0 0 24 24">
          <path fill="#D97757" fillRule="evenodd" clipRule="evenodd" d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z" />
        </svg>
      );
    case "codex":
      return (
        <svg {...common} viewBox="2 2 20 20">
          <path fill={`url(#${gradient})`} d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z" />
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="12" x2="12" y1="3" y2="21">
              <stop stopColor="#B1A7FF" /><stop offset=".5" stopColor="#7A9DFF" /><stop offset="1" stopColor="#3941FF" />
            </linearGradient>
          </defs>
        </svg>
      );
    case "gemini":
      return (
        <svg {...common} viewBox="0 0 24 24">
          <path fill={`url(#${gradient})`} d="M0 4.391A4.391 4.391 0 014.391 0h15.217A4.391 4.391 0 0124 4.391v15.217A4.391 4.391 0 0119.608 24H4.391A4.391 4.391 0 010 19.608V4.391z" />
          <path fill="#1E1E2E" fillRule="evenodd" clipRule="evenodd" d="M19.74 1.444a2.816 2.816 0 012.816 2.816v15.48a2.816 2.816 0 01-2.816 2.816H4.26a2.816 2.816 0 01-2.816-2.816V4.26A2.816 2.816 0 014.26 1.444h15.48zM7.236 8.564l7.752 3.728-7.752 3.727v2.802l9.557-4.596v-3.866L7.236 5.763v2.801z" />
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="24" x2="0" y1="6.587" y2="16.494">
              <stop stopColor="#EE4D5D" /><stop offset=".328" stopColor="#B381DD" /><stop offset=".476" stopColor="#207CFE" />
            </linearGradient>
          </defs>
        </svg>
      );
    case "opencode":
      return (
        <svg {...common} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
          <path d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
        </svg>
      );
    default: {
      // agents without a drawn mark: their initials on a tinted square (hue from the id, so each keeps its colour)
      const [first = "", second = ""] = agentOf(agent).label.split(/\s+/);
      const letters = (second && first.length < 6 ? first[0]! + second[0]! : first.slice(0, 2)).toUpperCase();
      const hue = [...agent].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
      return (
        <svg {...common} viewBox="0 0 24 24">
          <rect width="24" height="24" rx="6" fill={`hsl(${hue} 55% 45%)`} />
          <text x="12" y="16.2" textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff" fontFamily="system-ui, sans-serif">{letters}</text>
        </svg>
      );
    }
  }
}
