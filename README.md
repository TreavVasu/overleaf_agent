<h1 align="center">
  <br>
  <a href="https://www.overleaf.com"><img src="doc/logo.png" alt="Overleaf" width="300"></a>
</h1>

<h4 align="center">An open-source online real-time collaborative LaTeX editor.</h4>

<p align="center">
  <a href="https://github.com/overleaf/overleaf/wiki">Wiki</a> •
  <a href="https://www.overleaf.com/for/enterprises">Server Pro</a> •
  <a href="#contributing">Contributing</a> •
  <a href="https://mailchi.mp/overleaf.com/community-edition-and-server-pro">Mailing List</a> •
  <a href="#authors">Authors</a> •
  <a href="#license">License</a>
</p>

<img src="doc/screenshot.png" alt="A screenshot of a project being edited in Overleaf Community Edition">
<p align="center">
  Figure 1: A screenshot of a project being edited in Overleaf Community Edition.
</p>

## Community Edition

[Overleaf](https://www.overleaf.com) is an open-source online real-time collaborative LaTeX editor. We run a hosted version at [www.overleaf.com](https://www.overleaf.com), but you can also run your own local version, and contribute to the development of Overleaf.

## Running locally

Run the editor, collaboration services, history and LaTeX compiler on one computer. The launcher follows the [service layout in the local development guide](https://github.com/overleaf/overleaf/issues/1018#issuecomment-3179761569) with the Node and Yarn versions used by this checkout. You do not need Docker, MongoDB, Redis, PostgreSQL, nginx or a cloud account.

> [!CAUTION]
> **Use only trusted projects on a trusted computer.** LaTeX runs as your OS user with access to your files and network. Compiles have no sandbox or enforced timeout. The development server and internal APIs listen on loopback. Keep them private, including from other users of the same machine. Never expose them through a public tunnel.

### First run

Use macOS or Linux on x64 or arm64. Install Node.js 24.18.1 or later in the 24.x series, npm, Corepack, Git, curl, tar with xz support, Perl and native build tools. On macOS the Xcode Command Line Tools supply the compiler. Allow several GB of free disk space. If you use nvm, `nvm install` selects the version in `.nvmrc`.

Run these commands from the repository root, where `package.json` lives.

```sh
npm run local:setup
npm run local
```

Setup uses the locked Yarn workspaces and skips the Cypress browser download. If `latexmk` and `pdflatex` are missing, it downloads a checksum-verified [TinyTeX](https://github.com/rstudio/tinytex-releases) distribution into `.overleaf-local/TinyTeX` and installs SyncTeX there. It leaves system TeX installations alone. The first setup needs internet access.

1. Wait for **Overleaf is ready**. The first editor bundle can take a few minutes.
2. Open [the launchpad](http://127.0.0.1:3808/launchpad) to create the first administrator with a username and password. Sign in to start editing. No email verification is required.
3. Open [Projects](http://127.0.0.1:3808/project) and choose **New Project → Blank Project**. Edit `main.tex` and click **Recompile**.
4. Press **Ctrl+C** in the terminal and wait for shutdown before closing it. On later runs use `npm run local` and open [Projects](http://127.0.0.1:3808/project).

### Local accounts

Only administrators can [create additional users](http://127.0.0.1:3808/admin/register). New accounts can sign in immediately. Use [Account Settings](http://127.0.0.1:3808/user/settings) to change a username or password. There is no email recovery service. For compatibility with sharing and project metadata, the editor represents a username such as `alex` as `alex@local.invalid`.

At startup, the local web service moves existing bcrypt password hashes into SQLite. Existing accounts keep their email login, password, profile ID and projects. The service commits each credential before removing its old copy. If the two stores contain different hashes for one profile, startup stops to avoid overwriting either one.

### Local data and backups

The default data folder is `.overleaf-local/data`. It is private and ignored by Git. Stop the launcher before backing up or restoring the **whole folder**. Keep it safe because it contains account information, sessions, project files and secrets. This starts a fresh instance and leaves any existing deployment data untouched. It does not convert old database volumes.

| Data                                                     | Local storage                                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local logins                                             | SQLite in `users.sqlite`. A SHA-256 key derived from the profile ID links the `users` row to its salted bcrypt hash in `credentials` through a foreign key.               |
| Profiles, projects, documents, chat and history metadata | File-backed `@lossless.org/nosqldb` in `documents/`. The launcher manages its bundled native engine over a private Unix socket. Existing MongoDB drivers use this socket. |
| Sessions, queues, locks and live editing                 | An embedded Valkey WebAssembly instance on a dynamically assigned loopback port. SQLite in `state.sqlite` stores snapshots, key expiration times and the instance secret. |
| Files, history blobs, compile inputs and PDF outputs     | Local folders under the same data directory.                                                                                                                              |

The launcher checkpoints changed cache data every second, flushes open projects on shutdown and writes a final checkpoint. A forced kill or power failure can lose recent edits. Full cache snapshots are intended for a small local instance.

### Options and troubleshooting

- Use `OVERLEAF_LOCAL_DATA=/absolute/private/path npm run local` to choose another data folder. Only run one instance at a time.
- Free ports 3000, 3003, 3009, 3010, 3013, 3016, 3026, 3042, 3048, 3049, 3054, 3100 and 3808 before starting. The browser uses port 3808 for both HTTP and live edits.
- Use `OVERLEAF_SKIP_TEX=1 npm run local:setup` to skip the TeX download. Compiling requires a local TeX installation. SyncTeX enables jumping between PDF and source. The portable distribution covers common packages. To add another package, run `"$PWD"/.overleaf-local/TinyTeX/bin/*/tlmgr install package-name`.
- Use `LOG_LEVEL=warn npm run local` for more service logs or `SOURCE_MAPS=true npm run local` for frontend source maps. Node may print experimental WASI or SQLite warnings.
- Outgoing email, the Java Git bridge and hosted-only integrations are disabled. The launcher starts the Community Edition services needed for the local editor.

### Verify the setup

Run `npm run local:test` to run the compiler unit suite and check SQLite account migration, credential deletion, persistence, transaction rollback, unique indexes, message delivery, expiry and service configuration.

With the app stopped and Google Chrome installed, run `npm run local:smoke` for an isolated browser test. It checks user creation, administrator permissions, username and password changes, and sign-in after migration. It also edits a project in two tabs, compiles and downloads a PDF, and checks navigation with SyncTeX when available. It then uploads that PDF, restarts the app and verifies the upload, a new compile, saved edits and history. Both commands use temporary data.

## Enterprise

If you want help installing and maintaining Overleaf in your lab or workplace, we offer an officially supported version called [Overleaf Server Pro](https://www.overleaf.com/for/enterprises). It also includes more features for security (SSO with LDAP or SAML), administration and collaboration (e.g. tracked changes). [Find out more!](https://www.overleaf.com/for/enterprises)

## Keeping up to date

Sign up to the [mailing list](https://mailchi.mp/overleaf.com/community-edition-and-server-pro) to get updates on Overleaf releases and development.

## Contributing

Please see the [CONTRIBUTING](CONTRIBUTING.md) file for information on contributing to the development of Overleaf.

## Authors

[The Overleaf Team](https://www.overleaf.com/about)

## License

The code in this repository is released under the GNU AFFERO GENERAL PUBLIC LICENSE, version 3. A copy can be found in the [`LICENSE`](LICENSE) file.

Copyright (c) Overleaf, 2014-2025.
