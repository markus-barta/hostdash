window.HOSTDASH_CONFIG = {
  slug: "csb1",
  storageKey: "hostdash.csb1",
  noCard: [
    "csb1-hostdash-1", // This board's own nginx container.
    "hausv-next", // Separate product; no cards on this board.
    "hausv-next-fixture-1", // Separate product; no cards on this board.
    "hausv-next-fixture-smtp-1", // Separate product; no cards on this board.
    "hausvogt", // Separate product; no cards on this board.
    "hausvogt-pdfworker", // Separate product; no cards on this board.
    "hausvogt-postgres", // Separate product; no cards on this board.
    "hausvogt-worker", // Separate product; no cards on this board.
  ],
  host: {
    name: "csb1",
    role: "cloud apps",
    os: "NixOS",
    fqdn: "cs1.barta.cm",
    ip: "152.53.64.166",
    title: "csb1 · cloud apps",
    heading: "Services",
  },
  meta: [
    { text: "hosts/csb1/docker", code: true },
    { text: "csb1", code: true },
    "Europe/Vienna",
  ],
  wings: [
    { id: "edge", name: "Edge & Identity", color: "var(--home)", icon: "shield-alert" },
    { id: "docs", name: "Docs & Work", color: "var(--media)", icon: "book-open" },
    { id: "platforms", name: "Platforms", color: "var(--signals)", icon: "server" },
    { id: "sites", name: "Sites", color: "var(--safety)", icon: "globe" },
    { id: "data", name: "Data & Sidecars", color: "var(--infra)", icon: "database" },
    { id: "housekeeping", name: "Housekeeping", color: "var(--soft)", icon: "refresh-cw" },
  ],
  services: [
    { wing: "edge", name: "Traefik API", container: "csb1-traefik-1", purpose: "Public TLS edge and Docker router", icon: "shield-alert", passive: true, foot: "API local-only · 127.0.0.1:8099" },
    { wing: "edge", name: "Zitadel", container: "zitadel", purpose: "INSPR identity provider", icon: "key-round", url: "https://auth.inspr.at/", port: ":443" },
    { wing: "edge", name: "inspr-auth", container: "inspr-auth", purpose: "Magic-link and session gateway for inspr.at", icon: "shield-alert", url: "https://inspr.at/enter", port: ":443" },
    { wing: "edge", name: "docker socket proxy", container: "csb1-docker-proxy-traefik-1", purpose: "Read-only Docker API for Traefik discovery", icon: "server", passive: true, foot: "internal · :2375" },
    { wing: "edge", name: "HostDash login", container: "csb1-hostdash-auth-1", purpose: "OIDC sign-in for this dashboard via auth.inspr.at", icon: "key-round", passive: true, foot: "/oauth2 · forward-auth" },

    { wing: "docs", name: "Docmost", container: "csb1-docmost-1", purpose: "Team knowledge base", icon: "book-open", url: "https://docmost.barta.cm/", port: ":443" },
    { wing: "docs", name: "Paperless", container: "csb1-paperless-1", purpose: "Document archive and OCR", icon: "file-text", url: "https://paperless.barta.cm/", port: ":443" },
    { wing: "docs", name: "Excalidraw", container: "csb1-excalidraw-1", purpose: "Self-hosted whiteboard", icon: "pen-tool", url: "https://draw.barta.cm/", port: ":443" },
    { wing: "docs", name: "Aeon", container: "aeon", purpose: "PAIMOS AEON project management (succeeds PPM)", icon: "logo-paimos", url: "https://aeon.barta.cm/", port: ":443" },
    { wing: "docs", name: "aeon-watch", unit: "aeon-watch.timer", purpose: "Pages on Aeon API 5xx rate and auth health", icon: "bell-ring", passive: true, foot: "30 s timer · watchdog" },

    { wing: "platforms", name: "MinIO", container: "minio", purpose: "Object storage console for app attachments", icon: "box", url: "https://minio.barta.cm/", port: ":443" },
    { wing: "platforms", name: "Pharos", container: "pharosd", purpose: "Fleet status dashboard and beacon receiver", icon: "radar", url: "https://flow.inspr.at/pharos", port: ":443", probe: false, note: "Cross-Origin-Resource-Policy: same-origin blocks browser probes from this board; status comes from the host" },
    { wing: "platforms", name: "Aithema", unit: "aithema-workspace.service", purpose: "INSPR Flow workspace, the flow.inspr.at landing", icon: "workflow", url: "https://flow.inspr.at/aithema", port: ":443" },
    { wing: "platforms", name: "WEG Portal (pause page)", container: "csb1-hausv-pause-1", purpose: "Pause page for jhw22.hausv.org; the old portal app is retired", icon: "house", passive: true, foot: "no portal" },
    { wing: "platforms", name: "hausv-alerts", unit: "hausv-alerts.timer", purpose: "Pages on HAUSV snapshot, health and app signals", icon: "bell-ring", passive: true, foot: "5 min timer · alerts" },

    { wing: "sites", name: "INSPR site", container: "inspr-www", purpose: "Public INSPR web presence", icon: "globe", url: "https://www.inspr.at/", port: ":443", status: "external", note: "Public site sends CORP same-origin; browser probes from HostDash are intentionally disabled" },
    { wing: "sites", name: "PAIMOS site", container: "paimos-www", purpose: "Public PAIMOS web presence", icon: "logo-paimos", url: "https://paimos.com/", port: ":443", probe: false, note: "Cross-Origin-Resource-Policy: same-origin blocks browser probes from this board; status comes from the host" },
    { wing: "sites", name: "jobs.at", container: "csb1-jobs-at-1", purpose: "Austrian labor-market exposition", icon: "briefcase", url: "https://zukunftschance.ai.barta.cm/", port: ":443" },
    { wing: "sites", name: "barta.cm", container: "csb1-barta-public-1", purpose: "Public barta.cm pages for production OAuth", icon: "globe", url: "https://barta.cm/", port: ":443" },
    { wing: "sites", name: "BYTEPOETS", container: "csb1-bytepoets-memorial-1", purpose: "BYTEPOETS memorial page", icon: "globe", url: "https://bytepoets.com/", port: ":443" },
    { wing: "sites", name: "jhw22 heat pump", container: "csb1-jhw22-wp-1", purpose: "WEG heat-pump project page (PIN-gated)", icon: "house", url: "https://jhw22-wp.hausv.org/", port: ":443" },

    { wing: "data", name: "Docmost Postgres", container: "csb1-docmost-db-1", purpose: "Docmost relational store", icon: "database", passive: true, foot: "postgres · internal" },
    { wing: "data", name: "Docmost Redis", container: "csb1-docmost-redis-1", purpose: "Docmost cache and jobs", icon: "database", passive: true, foot: "redis · internal" },
    { wing: "data", name: "Paperless Postgres", container: "csb1-paperless-db-1", purpose: "Paperless relational store", icon: "database", passive: true, foot: "postgres · internal" },
    { wing: "data", name: "Paperless Redis", container: "csb1-paperless-redis-1", purpose: "Paperless cache and task queue", icon: "database", passive: true, foot: "redis · internal" },
    { wing: "data", name: "Paperless Tika", container: "csb1-paperless-tika-1", purpose: "Document text extraction sidecar", icon: "file-text", passive: true, foot: ":9998 internal" },
    { wing: "data", name: "Paperless Gotenberg", container: "csb1-paperless-gotenberg-1", purpose: "Office/PDF conversion sidecar", icon: "file-text", passive: true, foot: ":3000 internal" },
    { wing: "data", name: "Zitadel Postgres", container: "zitadel-postgres", purpose: "Zitadel identity database", icon: "database", passive: true, foot: "postgres · internal" },
    { wing: "data", name: "Aeon Postgres", container: "aeon-db", purpose: "Aeon relational store (pgvector)", icon: "database", passive: true, foot: "postgres · internal" },
    { wing: "data", name: "HAUSV Postgres", container: "hausv-postgres", purpose: "Staged HAUSV database; SQLite stays primary", icon: "database", passive: true, foot: "postgres · internal" },

    { wing: "housekeeping", name: "restic", container: "csb1-restic-cron-hetzner-1", purpose: "Nightly backup to Hetzner Storage Box", icon: "hard-drive-download", passive: true, foot: "01:30 daily · backup" },
    { wing: "housekeeping", name: "SMTP relay", container: "csb1-smtp-1", purpose: "Outbound container mail", icon: "mail", passive: true, foot: ":25 internal · relay" },
    { wing: "housekeeping", name: "Container updates", unit: "compose-csb1-update.timer", purpose: "Weekly updates for the compose stack", icon: "refresh-cw", passive: true, foot: "Sat 05:00 · scheduled" },
    { wing: "housekeeping", name: "pharos-beacon", container: "pharos-beacon", purpose: "Host status to local pharosd", icon: "radar", passive: true, foot: "beacon · outbound only" },
    { wing: "housekeeping", name: "Aeon DB snapshot", unit: "aeon-postgres-backup-snapshot.timer", purpose: "Aeon Postgres recovery point before restic", icon: "hard-drive-download", passive: true, foot: "01:05 daily · snapshot" },
    { wing: "housekeeping", name: "HAUSV DB snapshot", unit: "hausv-postgres-backup-snapshot.timer", purpose: "HAUSV Postgres dump before restic", icon: "hard-drive-download", passive: true, foot: "01:10 daily · snapshot" },
    { wing: "housekeeping", name: "fleet-peer-watch", unit: "fleet-peer-watch.timer", purpose: "Pages when csb0's alert poller goes silent", icon: "bell-ring", passive: true, foot: "10 min timer · watchdog" },
    { wing: "housekeeping", name: "tailnet-watch", unit: "tailnet-watch.timer", purpose: "Pages when csb1's tailnet view breaks", icon: "bell-ring", passive: true, foot: "10 min timer · watchdog" },
    { wing: "housekeeping", name: "fleet-drift", unit: "fleet-drift.timer", purpose: "Pages when a host runs a generation behind main", icon: "bell-ring", passive: true, foot: "hourly · watchdog" },
    { wing: "housekeeping", name: "fleet-heartbeat", unit: "fleet-heartbeat.socket", purpose: "Alert-poller heartbeat for csb0's ops-alerts", icon: "radar", passive: true, foot: "tailnet :9107 · heartbeat" },
  ],
};
