export const GATEWAY_ADMIN_PAGE_STYLE_WORKSPACE = `
      .workspace {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(340px, 0.62fr);
        gap: 16px;
      }

      .operations-grid {
        display: grid;
        grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
        gap: 16px;
      }

      .query-grid {
        display: grid;
        grid-template-columns: minmax(0, 0.96fr) minmax(0, 1.04fr);
        gap: 16px;
      }

      .query-form {
        display: grid;
        gap: 16px;
      }

      .scope-switcher {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }

      .query-field-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 14px;
      }

      .query-field-grid[hidden] {
        display: none;
      }

      .query-summary {
        display: grid;
        gap: 8px;
      }

      .query-summary-path {
        padding: 10px 12px;
        border-radius: var(--radius-md);
        background: var(--primary-soft);
        border: 1px solid var(--line);
        font-size: 12px;
        word-break: break-word;
      }

      .query-results {
        list-style: none;
        padding: 0;
        margin: 14px 0 0;
        display: grid;
        gap: 14px;
      }

      .query-results li {
        padding-top: 14px;
        border-top: 1px solid var(--line);
      }

      .query-results li:first-child {
        padding-top: 0;
        border-top: 0;
      }

      .inspection-grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 16px;
      }

      .workspace-stack {
        display: grid;
        gap: 14px;
      }

      .workspace-label {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0;
        color: var(--muted);
      }

      .workspace-label::before {
        content: "";
        width: 26px;
        height: 1px;
        background: currentColor;
      }

      .workspace-card {
        background: var(--surface-soft);
      }

      .workspace-header {
        display: flex;
        justify-content: space-between;
        gap: 14px;
        align-items: start;
      }

      .workspace-header p {
        margin: 8px 0 0;
        color: var(--muted);
        line-height: 1.5;
        font-size: 14px;
      }

      .workspace-code {
        margin-top: 10px;
        padding: 10px 12px;
        border-radius: var(--radius-md);
        background: var(--primary-soft);
        border: 1px solid var(--line);
        font-size: 12px;
        overflow-wrap: anywhere;
      }

      .workspace-block {
        margin-top: 14px;
      }

      .workspace-block h4 {
        margin: 0 0 8px;
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0;
        color: var(--muted);
      }

      .workspace-block p {
        margin: 0;
        color: var(--ink);
        line-height: 1.6;
      }

      .workspace-list {
        margin: 0;
        padding-left: 18px;
        color: var(--ink);
      }

      .workspace-list li {
        margin-top: 6px;
        overflow-wrap: anywhere;
      }

      .detail-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        margin: 0;
      }

      .detail-grid div {
        min-width: 0;
        padding: 10px 12px;
        border: 1px solid var(--line);
        border-radius: var(--radius-md);
        background: #ffffff;
      }

      .detail-grid dt {
        color: var(--muted);
        font-size: 11px;
        text-transform: uppercase;
        letter-spacing: 0;
      }

      .detail-grid dd {
        margin: 5px 0 0;
        font-size: 13px;
        line-height: 1.45;
        overflow-wrap: anywhere;
      }

      .section-note {
        margin-top: 8px;
        color: var(--muted);
        font-size: 12px;
        line-height: 1.5;
      }

      .raw-details summary {
        cursor: pointer;
        color: var(--muted);
        font-size: 13px;
        font-weight: 600;
      }

      .artifact-preview {
        margin-top: 12px;
        padding: 12px;
        border-radius: var(--radius-md);
        background: var(--primary-soft);
        border: 1px solid var(--line);
        font-size: 12px;
        line-height: 1.65;
        max-height: 340px;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-word;
      }

      .note-help {
        margin-top: 6px;
        color: var(--muted);
        font-size: 12px;
      }

      .notice {
        display: none;
        padding: 12px 14px;
        border-radius: var(--radius-lg);
        border: 1px solid var(--line);
        font-size: 14px;
      }

      .notice.show { display: block; }
      .notice.ok { background: var(--ok-soft); color: var(--ok); }
      .notice.warn { background: var(--warn-soft); color: var(--warn); }
      .notice.danger { background: var(--danger-soft); color: var(--danger); }

      .action-hint {
        margin-top: 8px;
        color: var(--muted);
        font-size: 12px;
        line-height: 1.45;
      }

      .item-actions {
        margin-top: 10px;
      }

      .tiny {
        padding: 7px 12px;
        font-size: 12px;
      }
`;
