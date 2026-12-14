# Start Overleaf locally

Open a terminal in the folder containing this file and `package.json`. If you are in the parent workspace, run `cd overleaf_agent` first.

## Start the editor

If setup has already run on this computer, use just this command.

```sh
npm run local
```

Wait for **Overleaf is ready** and leave the terminal open. The first build can take a few minutes.

- **First sign-in** — Open [Launchpad](http://127.0.0.1:3808/launchpad). Choose a username and a password of at least 8 characters, then sign in. This first account is the administrator. You don't need an email address or verification code.
- **Returning users** — [Sign in](http://127.0.0.1:3808/login) with your username and password. If you already had a local account, use your existing email address and password. Your projects stay linked to your account.
- **Add users** — Sign in as the administrator and open [Add a local user](http://127.0.0.1:3808/admin/register). Each account works immediately.
- **Change your username or password** — Open [Account Settings](http://127.0.0.1:3808/user/settings). Keep your password somewhere safe. Email recovery is unavailable locally.

To try the editor, choose **New Project → Blank Project**, edit `main.tex` and click **Recompile**.

## Try the Agent tab

1. Open **Settings → API keys** in a project, or use [Account Settings](http://127.0.0.1:3808/user/settings).
2. Enter the provider name, choose the SDK compatibility, paste the API key and click **Save API key**. The optional **Valid through** date includes that whole day in the computer's local time. Supported providers are OpenAI, OpenRouter, DeepSeek, Groq and Gemini with **OpenAI-compatible**, Anthropic or Claude with **Anthropic**, and Gemini with **Google Gemini**.
3. On the [projects page](http://127.0.0.1:3808/project), add your background under **Your contexts**, one context per topic, such as Projects, Education and GPA, or Work history. Contexts are encrypted on this computer.
4. Open a project that has a resume layout in a `.tex` file. Click the robot icon (**Agent**), select an API and click **Start Agent**.
5. In the popup, choose the **Template**, tick the contexts to use, and paste the job title and description with **Include job description** ticked. Optionally add a message about what to emphasize. Check the **Model** and the **New document title**, then click **Draft resume**.

The agent sends the template, the selected contexts, the job and your message to your provider. It adds the resume to the project as a new `.tex` file next to the template, then opens and compiles it. Your template and main document are not changed. The model can use only the facts in your contexts and message. Review the draft before you send it.

## Set up a fresh checkout

Use macOS or Linux with Node.js 24.18.1 or later in the 24.x series, npm, Corepack, Git, curl, tar with xz support, Perl and native build tools. If you use nvm, run `nvm install` in this folder to select the version pinned in `.nvmrc`.

Connect to the internet and run both commands in order.

```sh
npm run local:setup
npm run local
```

Setup installs dependencies and downloads a local copy of TinyTeX if needed. The launcher starts the local databases automatically. You do not need Docker.

## Stop safely

Press **Ctrl+C** in the terminal and wait for the command prompt to return. To back up your projects and accounts, copy the entire `.overleaf-local/data/` folder while Overleaf is stopped. Keep the backup private. It includes `users.sqlite` with logins and encrypted API keys, and `state.sqlite` with the secret needed to unlock them.

> **Only compile trusted projects.** LaTeX runs without a sandbox and can access your files and network.
