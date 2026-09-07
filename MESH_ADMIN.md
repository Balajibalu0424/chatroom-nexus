# MeshCentral admin entry

Remote control uses `https://mesh.chatroom.balajios.xyz/`. The `/admin` and
`/admin/` paths are convenient entry shortcuts that redirect to MeshCentral's
existing console on the same domain. They do not bypass login, create an account,
change passwords, or move the separate Next.js dashboard onto the MeshCentral
server. The chatroom home page remains unchanged.

The MeshCentral account is separate from the Next.js portal's `ops-admin` account.
Passwords are stored as hashes and cannot be recovered from configuration.

## Applying the shortcut

Run `scripts/mesh-admin-shortcut.cjs` using Node on the MeshCentral server. It
expects `/opt/meshcentral/meshcentral-data/config.json`, performs a dry run by
default, and saves changes only with `--apply`. It preserves other configuration,
refuses conflicting redirects, creates a private server-local backup, and
atomically replaces the configuration while retaining its ownership and mode.
Restart the `meshcentral` service after a change. Existing sessions are briefly
disconnected during the restart; agents reconnect automatically.

To roll back, restore the backup named in the script output and restart the
service. Never copy the live config or its backup into the repository.

Verify both shortcut URLs return a redirect to `/`, the final login page loads,
and registered agents return online. The main chatroom needs no deployment.

Reference: [MeshCentral redirect configuration](https://github.com/Ylianst/MeshCentral/blob/master/meshcentral-config-schema.json).
