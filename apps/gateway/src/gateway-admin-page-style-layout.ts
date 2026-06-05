export const GATEWAY_ADMIN_PAGE_STYLE_LAYOUT = `
      .board {
        display: grid;
        gap: 18px;
      }

      .metrics {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        gap: 16px;
      }

      .metric {
        padding: 20px;
        border-radius: var(--radius-lg);
        min-height: 158px;
        display: grid;
        align-content: space-between;
        opacity: 0;
        transform: translateY(16px);
        animation: reveal 620ms cubic-bezier(.2,.9,.2,1) forwards;
      }

      .metric:nth-child(2) { animation-delay: 60ms; }
      .metric:nth-child(3) { animation-delay: 120ms; }
      .metric:nth-child(4) { animation-delay: 180ms; }
      .metric:nth-child(5) { animation-delay: 240ms; }

      .metric-label {
        color: var(--muted);
        font-size: 13px;
      }

      .metric-value {
        font-size: clamp(2.1rem, 3vw, 3.4rem);
        font-weight: 700;
        line-height: 1;
        margin-top: 16px;
      }

      .metric-meta {
        color: var(--muted);
        font-size: 13px;
        line-height: 1.5;
      }

      .grid {
        display: grid;
        grid-template-columns: minmax(0, 1.05fr) minmax(340px, 0.62fr);
        gap: 16px;
      }

      .panel {
        padding: 18px;
        border-radius: var(--radius-lg);
      }

      .panel-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        margin-bottom: 16px;
        padding-bottom: 14px;
        border-bottom: 1px solid var(--line);
        box-shadow: inset 0 -2px 0 rgba(217, 167, 43, 0.65);
      }

      .panel-header p {
        margin: 6px 0 0;
        color: var(--muted);
        font-size: 14px;
        line-height: 1.55;
      }

      .status-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .badge {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 600;
      }

      .badge.ok { background: var(--ok-soft); color: var(--ok); }
      .badge.warn { background: var(--warn-soft); color: var(--warn); }
      .badge.danger { background: var(--danger-soft); color: var(--danger); }
      .badge.neutral { background: var(--primary-soft); color: var(--ink); }
      .badge.blue { background: var(--blue-soft); color: var(--blue); }

      .inline-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
      }

      .list-toolbar {
        display: grid;
        gap: 10px;
        margin: 12px 0;
      }

      .selection-summary {
        color: var(--muted);
        font-size: 12px;
        line-height: 1.45;
      }

      .panel-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
      }

      .subpanel,
      .workspace-card {
        border-radius: var(--radius-lg);
        padding: 14px;
        background: var(--surface-soft);
        border: 1px solid var(--line);
      }

      .subpanel h3,
      .workspace-card h3 {
        margin: 0 0 8px;
        font-size: 14px;
      }

      .subpanel dl,
      .workspace-stats {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px 12px;
        margin: 0;
      }

      .subpanel dt,
      .workspace-stats dt {
        color: var(--muted);
        font-size: 12px;
      }

      .subpanel dd,
      .workspace-stats dd {
        margin: 4px 0 0;
        font-size: 20px;
        font-weight: 600;
      }

      .lists {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
        gap: 16px;
      }

      .list-card {
        border-radius: var(--radius-lg);
        padding: 18px;
        min-height: 300px;
      }

      .list-card ul {
        list-style: none;
        padding: 0;
        margin: 16px 0 0;
        display: grid;
        gap: 12px;
      }

      .list-card li {
        padding: 12px 0 0;
        border-top: 1px solid var(--line);
      }

      .list-card li:first-child {
        border-top: 0;
        padding-top: 0;
      }

      .list-title {
        font-weight: 600;
        line-height: 1.45;
      }

      .list-meta {
        margin-top: 6px;
        color: var(--muted);
        font-size: 13px;
        line-height: 1.45;
      }

      .learning-select-label {
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .mono {
        font-family: "JetBrains Mono", "SFMono-Regular", monospace;
      }

      .empty {
        color: var(--muted);
        font-size: 14px;
      }

      .footer-note {
        margin-top: 18px;
        color: var(--muted);
        font-size: 13px;
      }
`;
