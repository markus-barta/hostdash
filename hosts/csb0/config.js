window.HOSTDASH_CONFIG = {
  slug: "csb0",
  storageKey: "hostdash.csb0",
  noCard: [
    "csb0-hostdash-1", // This board's own nginx container.
  ],
  host: {
    name: "csb0",
    role: "cloud smart home",
    os: "NixOS",
    fqdn: "cs0.barta.cm",
    ip: "89.58.63.96",
    title: "csb0 · cloud smart home",
    heading: "Services",
  },
  meta: [
    { text: "hosts/csb0/docker", code: true },
    { text: "csb0", code: true },
    "Europe/Vienna",
  ],
  wings: [
    { id: "edge", name: "Edge & Access", color: "var(--home)", icon: "radio-tower" },
    { id: "smart", name: "Smart Home", color: "var(--media)", icon: "workflow" },
    { id: "ops", name: "Ops & Fleet", color: "var(--signals)", icon: "radar" },
    { id: "housekeeping", name: "Housekeeping", color: "var(--infra)", icon: "refresh-cw" },
  ],
  services: [
    { wing: "edge", name: "Traefik API", container: "csb0-traefik-1", purpose: "Public TLS edge and Docker router", icon: "shield-alert", passive: true, foot: "API local-only · 127.0.0.1:8099" },
    { wing: "edge", name: "Headscale", container: "headscale", purpose: "Tailnet control plane", icon: "radio-tower", url: "https://hs.barta.cm/", port: ":443" },
    { wing: "edge", name: "Tesla Fleet Key", container: "csb0-tesla-fleet-key-1", purpose: "Tesla Fleet API domain-verification key host", icon: "key-round", url: "https://ev.barta.cm/.well-known/appspecific/com.tesla.3p.public-key.pem", port: ":443" },
    { wing: "edge", name: "docker socket proxy", container: "csb0-docker-proxy-traefik-1", purpose: "Read-only Docker API for Traefik discovery", icon: "server", passive: true, foot: "internal · :2375" },
    { wing: "edge", name: "HostDash login", container: "csb0-hostdash-auth-1", purpose: "OIDC sign-in for HostDash and Joe via auth.inspr.at", icon: "key-round", passive: true, foot: "/oauth2 · forward-auth" },

    { wing: "smart", name: "Node-RED", container: "csb0-nodered-1", purpose: "Cloud automation flows and Telegram hooks", icon: "logo-nodered", url: "https://home.barta.cm/", port: ":443" },
    { wing: "smart", name: "Mosquitto", container: "csb0-mosquitto-1", purpose: "MQTT broker for smart-home telemetry", icon: "logo-mqtt", passive: true, foot: ":8883 tls · :1883 internal" },

    { wing: "ops", name: "Uptime Kuma", container: "csb0-uptime-kuma-1", purpose: "Cloud and public service uptime checks", icon: "bell-ring", url: "https://uptime.barta.cm/", port: ":443" },
    { wing: "ops", name: "Joe board", container: "csb0-joe-board-1", purpose: "JoeDesk household board and push inbox", icon: "briefcase", url: "https://cs0.barta.cm/joe/", port: ":443 /joe/" },
    { wing: "ops", name: "Push relay", container: "paimos-push-relay-relay-1", purpose: "Self-hosted relay for PAIMOS app notifications", icon: "bell-ring", passive: true, foot: "push.inspr.at · :8080 internal · API" },
    { wing: "ops", name: "pharos-beacon", container: "pharos-beacon", purpose: "Host status to pharosd on csb1", icon: "radar", passive: true, foot: "beacon · outbound only" },
    { wing: "ops", name: "ops-alerts", unit: "ops-alerts.timer", purpose: "Fleet alert poller for the Home Assistants, to Telegram", icon: "bell-ring", passive: true, foot: "15 min timer · alerts" },
    { wing: "ops", name: "fleet-heartbeat", unit: "fleet-heartbeat.socket", purpose: "Alert-poller heartbeat for csb1's peer watch", icon: "radar", passive: true, foot: "tailnet :9107 · heartbeat" },

    { wing: "housekeeping", name: "restic", container: "csb0-restic-cron-hetzner-1", purpose: "Nightly backup to Hetzner Storage Box", icon: "hard-drive-download", passive: true, foot: "01:30 daily · backup" },
    { wing: "housekeeping", name: "Container updates", unit: "compose-csb0-update.timer", purpose: "Weekly updates for the compose stack", icon: "refresh-cw", passive: true, foot: "Sat 05:00 · scheduled" },
  ],
};
