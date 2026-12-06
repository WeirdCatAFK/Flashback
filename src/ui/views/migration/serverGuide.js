/**
 * How to set up a Flashback server, shown by the migration assistant.
 * Call it with t at render time: titles, bodies, problems and fixes go through t; code is shown as is.
 * Written from docker-compose.yml, .env.example and the server guide. Keep it in step when those change:
 * tests/unit/serverGuide.test.js checks that every setting named here exists in .env.example.
 */

const COMPOSE = `services:
  flashback:
    image: ghcr.io/weirdcatafk/flashback-server:\${FLASHBACK_VERSION:-latest}
    restart: unless-stopped
    ports:
      - "\${FLASHBACK_BIND_ADDR:-127.0.0.1}:50500:50500"
    environment:
      FLASHBACK_VAULT_NAME: "\${FLASHBACK_VAULT_NAME:-shared}"
      FLASHBACK_USER_NAME: "\${FLASHBACK_USER_NAME:-Flashback Server}"
      FLASHBACK_USER_EMAIL: "\${FLASHBACK_USER_EMAIL:-server@example.com}"
      FLASHBACK_ALLOWED_ORIGINS: "\${FLASHBACK_ALLOWED_ORIGINS:-}"
      FLASHBACK_STORAGE_LIMIT: "\${FLASHBACK_STORAGE_LIMIT:-}"
    volumes:
      - flashback-data:/data
    stop_grace_period: 30s

volumes:
  flashback-data:`;

const ENV = `FLASHBACK_VAULT_NAME=shared
FLASHBACK_USER_NAME=Your Name
FLASHBACK_USER_EMAIL=you@example.com
FLASHBACK_BIND_ADDR=127.0.0.1
# Optional: how much room the server has
FLASHBACK_STORAGE_LIMIT=10GB`;

const CADDY = `flashback.example.com {
    reverse_proxy 127.0.0.1:50500
    request_body {
        max_size 60MB
    }
}`;

export function serverGuide(t) {
  return {
    docker: [
        {
            title: t("Install Docker"),
            body: t("Install Docker on the machine that will host the server. It should stay on, so everyone can reach the vault at any time."),
            code: "docker --version",
        },
        {
            title: t("Save the compose file"),
            body: t("Create a folder for the server and save this file in it as docker-compose.yml."),
            code: COMPOSE,
        },
        {
            title: t("Fill in the settings"),
            body: t("Save these settings as .env in the same folder. Set your name and email before the first start: they sign the vault's history. FLASHBACK_BIND_ADDR keeps the server private to this machine until a reverse proxy publishes it."),
            code: ENV,
        },
        {
            title: t("Start the server"),
            body: t("Start it in the background. It restarts on its own after a reboot."),
            code: "docker compose up -d",
        },
        {
            title: t("Copy the author token"),
            body: t("The first start prints the author token once, inside a banner in the log. Copy it: the server keeps only a fingerprint of it, so it cannot show it again."),
            code: "docker compose logs flashback",
        },
        {
            title: t("Put HTTPS in front"),
            body: t("Publish the server through a reverse proxy that adds HTTPS, such as Caddy. Without it, tokens and your vault would cross the network unencrypted."),
            code: CADDY,
        },
    ],
    zip: [
        {
            title: t("Download the server zip"),
            body: t("Download the server zip for your platform from the release page and unzip it. It needs Node 22. The standalone zip includes Node, so it needs nothing else."),
        },
        {
            title: t("Choose where the vault lives"),
            body: t("Set USER_DATA_PATH to a folder for the vault, and set your name and email before the first start."),
            code: "USER_DATA_PATH=/srv/flashback FLASHBACK_VAULT_NAME=shared FLASHBACK_USER_NAME=\"Your Name\" FLASHBACK_USER_EMAIL=you@example.com ./flashback-server.sh",
        },
        {
            title: t("Copy the author token"),
            body: t("The first start prints the author token once, inside a banner. Copy it: it cannot be shown again. On Windows, run flashback-server.cmd instead."),
        },
        {
            title: t("Put HTTPS in front"),
            body: t("Publish the server through a reverse proxy that adds HTTPS, such as Caddy."),
            code: CADDY,
        },
    ],
    troubleshooting: [
        {
            problem: t("I lost the author token"),
            fix: t("Mint a new one. It revokes every earlier author token."),
            code: "docker compose exec flashback npm run pure-token",
        },
        {
            problem: t("The app is refused because of its origin"),
            fix: t("Add the address you use to FLASHBACK_ALLOWED_ORIGINS in .env, then restart the server."),
        },
        {
            problem: t("The server already holds files"),
            fix: t("A vault can only move into an empty server. Start the server with a new FLASHBACK_VAULT_NAME."),
        },
    ],
  };
}
