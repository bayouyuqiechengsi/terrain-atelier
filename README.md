# Terrain Atelier

Terrain Atelier is an interactive contour-terrain editor for creating 2D maps and artistic 3D terrain models in the browser. It includes terrain presets, sculpting tools, contour styling, multiple material modes, route annotations, camera depth of field, terrain-image import, and PNG export. You can quickly create artistic terrain effects using this tool by editing the terrain, adjusting the camera focal length, and other methods.

You can create complex terrain by uploading contour lines; You can set route points to add routes and adjust the visual focus by changing the camera parameters. More personalized adjustments to your visual effects.

<img width="1465" height="750" alt="截屏2026-12-12 22 55 54" src="https://github.com/user-attachments/assets/aa94687e-df08-4691-8776-ae1890068eb3" />


<img width="1468" height="754" alt="截屏2026-12-12 17 43 57" src="https://github.com/user-attachments/assets/890facd5-ba07-443c-8053-fa7d11cacff6" />

url: https://bayouyuqiechengsi.github.io/terrain-atelier/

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
