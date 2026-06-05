export const GATEWAY_ADMIN_PAGE_STYLE_FOUNDATION = `      :root {
        --bg: #f6f7f8;
        --surface: #ffffff;
        --surface-soft: #fafbfc;
        --surface-muted: #f1f4f7;
        --panel: #ffffff;
        --panel-strong: #ffffff;
        --panel-muted: #f8fafc;
        --ink: #111827;
        --muted: #5f6b7a;
        --muted-2: #8994a3;
        --line: #e3e8ee;
        --line-strong: #d3dbe5;
        --primary: #111827;
        --primary-soft: rgba(17, 24, 39, 0.06);
        --accent: #d9a72b;
        --accent-soft: rgba(217, 167, 43, 0.12);
        --steel: #66768a;
        --steel-soft: rgba(102, 118, 138, 0.1);
        --warn: #b7791f;
        --warn-soft: #fff7df;
        --danger: #d92d20;
        --danger-soft: #feeceb;
        --ok: #0e9f6e;
        --ok-soft: #e7f6ef;
        --blue: #2f6feb;
        --blue-soft: #eaf1ff;
        --shadow: 0 18px 48px rgba(17, 24, 39, 0.07);
        --radius-xl: 8px;
        --radius-lg: 8px;
        --radius-md: 8px;
      }

      * { box-sizing: border-box; }

      html {
        scroll-behavior: smooth;
      }

      body {
        margin: 0;
        min-height: 100vh;
        color: var(--ink);
        background:
          linear-gradient(90deg, rgba(17, 24, 39, 0.035) 1px, transparent 1px),
          linear-gradient(rgba(17, 24, 39, 0.03) 1px, transparent 1px),
          var(--bg);
        background-size: 36px 36px;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      }

      a {
        color: inherit;
        text-decoration: none;
      }

      h1,
      h2,
      h3,
      h4,
      p {
        margin: 0;
      }

      .admin-layout {
        display: grid;
        grid-template-columns: 184px minmax(0, 1fr);
        min-height: 100vh;
      }

      .sidebar {
        position: sticky;
        top: 0;
        height: 100vh;
        display: grid;
        grid-template-rows: auto 1fr auto;
        gap: 24px;
        padding: 22px 14px;
        border-right: 1px solid var(--line);
        background: rgba(255, 255, 255, 0.92);
        backdrop-filter: blur(12px);
      }

      .brand-lockup {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        padding: 0 8px;
      }

      .brand-logo {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        padding: 4px;
        flex: 0 0 auto;
        background: #fffaf0;
        border: 1px solid var(--line);
        border-radius: var(--radius-md);
      }

      .brand-logo svg {
        display: block;
        width: 100%;
        height: 100%;
      }

      .brand-wordmark {
        display: grid;
        gap: 4px;
        min-width: 0;
        line-height: 1;
        font-size: 14px;
        font-weight: 800;
      }

      .brand-wordmark small {
        color: var(--muted-2);
        font-size: 12px;
        font-weight: 500;
        white-space: nowrap;
      }

      .sidebar-nav {
        display: grid;
        align-content: start;
        gap: 6px;
      }

      .sidebar-nav a {
        min-height: 42px;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 0 10px;
        border-radius: var(--radius-md);
        color: var(--muted);
        font-size: 14px;
        font-weight: 650;
      }

      .sidebar-nav a:hover,
      .sidebar-nav a.active {
        color: var(--ink);
        background: var(--surface-muted);
      }

      .sidebar-nav a.active {
        box-shadow: inset 3px 0 0 var(--accent);
      }

      .sidebar-nav span {
        width: 22px;
        height: 22px;
        display: grid;
        place-items: center;
        border: 1px solid var(--line-strong);
        border-radius: 6px;
        color: var(--ink);
        font-size: 11px;
        font-weight: 800;
      }

      .sidebar-note {
        padding: 10px 8px 0;
        color: var(--muted-2);
        font-size: 12px;
        line-height: 1.55;
      }

      .admin-main {
        min-width: 0;
      }

      .topbar {
        position: sticky;
        top: 0;
        z-index: 30;
        min-height: 72px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 20px;
        padding: 0 28px;
        border-bottom: 1px solid var(--line);
        background: rgba(255, 255, 255, 0.9);
        backdrop-filter: blur(12px);
      }

      .topbar h1 {
        font-size: 22px;
        line-height: 1.1;
      }

      .topbar p {
        margin-top: 4px;
        color: var(--muted);
        font-size: 13px;
      }

      .top-actions {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .shell {
        width: min(1320px, calc(100vw - 232px));
        margin: 0 auto;
        padding: 24px 28px 48px;
      }

      .masthead,
      .panel,
      .metric,
      .list-card {
        background: var(--panel);
        border: 1px solid var(--line);
        border-radius: var(--radius-lg);
        box-shadow: var(--shadow);
      }

      .masthead {
        display: grid;
        grid-template-columns: minmax(0, 1.1fr) minmax(340px, 0.72fr);
        gap: 16px;
        align-items: stretch;
        padding: 0;
        border: 0;
        background: transparent;
        box-shadow: none;
        margin-bottom: 18px;
      }

      .masthead > div:first-child,
      .connect-panel {
        border: 1px solid var(--line);
        border-radius: var(--radius-lg);
        background: var(--panel);
        box-shadow: var(--shadow);
      }

      .masthead > div:first-child {
        min-height: 300px;
        padding: 36px;
      }

      .brand-kicker {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 18px;
        color: var(--muted-2);
        font-family: "JetBrains Mono", "SFMono-Regular", monospace;
        font-size: 12px;
      }

      .brand-kicker::before {
        content: "-";
        color: var(--accent);
      }

      h1 {
        max-width: 880px;
        font-size: clamp(38px, 5vw, 64px);
        font-weight: 750;
        line-height: 1.1;
        letter-spacing: 0;
      }

      .subcopy {
        max-width: 74ch;
        margin-top: 20px;
        color: var(--muted);
        line-height: 1.75;
        font-size: 16px;
      }

      .status-strip {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        margin-top: 28px;
      }

      .pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 32px;
        padding: 0 11px;
        border-radius: 999px;
        border: 1px solid var(--line);
        background: var(--surface-soft);
        font-size: 12px;
        color: var(--muted);
      }

      .pill strong {
        color: var(--ink);
        font-weight: 750;
      }

      .connect-panel {
        display: grid;
        gap: 14px;
        align-content: start;
        padding: 22px;
        background: var(--surface-soft);
      }

      .connect-panel h2,
      .panel h2,
      .list-card h2 {
        font-size: 16px;
        letter-spacing: 0;
        color: var(--ink);
      }

      .connect-grid {
        display: grid;
        gap: 12px;
      }

      label {
        display: grid;
        gap: 6px;
        color: var(--muted);
        font-size: 13px;
      }

      input,
      textarea,
      select {
        width: 100%;
        min-height: 40px;
        padding: 0 11px;
        border-radius: var(--radius-md);
        border: 1px solid var(--line-strong);
        background: #ffffff;
        color: var(--ink);
        font: inherit;
      }

      input[type="checkbox"] {
        width: auto;
        min-height: auto;
        padding: 0;
      }

      textarea {
        min-height: 92px;
        padding: 11px;
        resize: vertical;
      }

      input:focus,
      textarea:focus,
      select:focus,
      button:focus-visible,
      a:focus-visible {
        outline: 2px solid rgba(217, 167, 43, 0.32);
        outline-offset: 2px;
        border-color: var(--accent);
      }

      .actions,
      .item-actions,
      .action-row {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }

      button {
        appearance: none;
        border: 0;
        cursor: pointer;
        border-radius: var(--radius-md);
        padding: 10px 14px;
        font: inherit;
        font-size: 13px;
        font-weight: 750;
        transition: transform 120ms ease, opacity 120ms ease, border-color 120ms ease;
      }

      button:hover { transform: translateY(-1px); }
      button:disabled {
        cursor: not-allowed;
        opacity: 0.5;
        transform: none;
      }

      .primary {
        color: #ffffff;
        background: var(--primary);
        border: 1px solid var(--primary);
      }

      .secondary {
        color: var(--primary);
        background: #ffffff;
        border: 1px solid var(--line-strong);
      }

      .ghost {
        color: var(--muted);
        background: transparent;
        border: 1px dashed var(--line-strong);
      }

      .danger-button {
        color: var(--danger);
        background: var(--danger-soft);
        border: 1px solid rgba(217, 45, 32, 0.22);
      }

      .warn-button {
        color: var(--warn);
        background: var(--warn-soft);
        border: 1px solid rgba(183, 121, 31, 0.22);
      }

      .ok-button {
        color: var(--ok);
        background: var(--ok-soft);
        border: 1px solid rgba(14, 159, 110, 0.22);
      }

      .runtime-note {
        margin: 0;
        color: var(--muted);
        font-size: 13px;
        line-height: 1.6;
      }
`;
