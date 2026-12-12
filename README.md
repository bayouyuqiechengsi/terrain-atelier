# Terrain Atelier

Terrain Atelier is an interactive contour-terrain editor for creating 2D maps and artistic 3D terrain models in the browser. It includes terrain presets, sculpting tools, contour styling, multiple material modes, route annotations, camera depth of field, terrain-image import, and PNG export. You can quickly create artistic terrain effects using this tool by editing the terrain, adjusting the camera focal length, and other methods.

## Local development

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build
```

The browser build is written to `dist/client`.

## Deployment

Every push to `main` runs the GitHub Actions workflow in `.github/workflows/deploy-pages.yml` and publishes `dist/client` to GitHub Pages. The Vite base path is derived from the GitHub repository name automatically.
