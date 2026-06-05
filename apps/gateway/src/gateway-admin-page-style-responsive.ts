export const GATEWAY_ADMIN_PAGE_STYLE_RESPONSIVE = `
      @keyframes reveal {
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }

      @media (max-width: 1180px) {
        .admin-layout {
          grid-template-columns: 1fr;
        }

        .sidebar {
          position: static;
          height: auto;
          grid-template-columns: auto 1fr;
          grid-template-rows: auto;
          align-items: center;
        }

        .sidebar-nav {
          display: flex;
          overflow-x: auto;
        }

        .sidebar-note {
          display: none;
        }

        .shell {
          width: min(100vw - 32px, 1280px);
        }

        .masthead,
        .grid,
        .lists,
        .metrics,
        .workspace,
        .operations-grid,
        .query-grid,
        .inspection-grid {
          grid-template-columns: 1fr;
        }

        .panel-grid,
        .subpanel dl,
        .workspace-stats {
          grid-template-columns: 1fr 1fr;
        }
      }

      @media (max-width: 840px) {
        .topbar {
          height: auto;
          min-height: 72px;
          align-items: flex-start;
          flex-direction: column;
          padding: 14px;
        }

        .top-actions {
          width: 100%;
          display: grid;
          grid-template-columns: 1fr 1fr;
        }

        .sidebar {
          padding: 14px 10px;
        }

        .sidebar-nav {
          width: 100%;
          gap: 8px;
          overflow-x: auto;
          padding-bottom: 2px;
        }

        .sidebar-nav a {
          flex: 0 0 auto;
          padding: 7px 9px;
          border: 1px solid var(--line);
          border-radius: var(--radius-md);
          background: #ffffff;
        }

        .masthead {
          padding: 24px;
        }
      }

      @media (max-width: 720px) {
        .shell {
          width: min(100vw - 20px, 100%);
          padding: 18px 0 36px;
        }

        .masthead,
        .panel,
        .list-card,
        .metric {
          padding: 16px;
        }

        .panel-grid,
        .subpanel dl,
        .workspace-stats,
        .detail-grid {
          grid-template-columns: 1fr;
        }
      }`;
