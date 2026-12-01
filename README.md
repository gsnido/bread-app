# General notes on the Bread app

In order to work remotely in the app development, remember to have an extra terminal with ssh:
```bash
ssh -L 5173:localhost:5173 <user>@<remote-host>
```

To start the server:
```bash
npm run dev
```

## Live app

The app is published at <https://gsnido.github.io/bread-app/>. Every push to `main` rebuilds and
redeploys it automatically (see `.github/workflows/deploy.yml` and the repo's Actions tab).

To install it on a phone:
- **Android (Chrome):** open the link, then tap "Install app" in the top bar, or use the menu, then "Add to Home screen".
- **iPhone/iPad (Safari):** open the link, tap Share, then "Add to Home Screen".

After the first visit the app works offline. When a new version is deployed, a banner offers
to reload; nothing changes until you tap "Reload".

Data lives only in the browser where it was entered (the installed app and the browser tab
count as the same place on Android, but not always on iOS). Use the Backup tab to move data
between devices and to keep copies.

To test the production build locally (it is served under `/bread-app/`, like on GitHub Pages):
```bash
npm run build
npm run preview
```


# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
