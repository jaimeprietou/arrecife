# Arrecife

Juego de estrategia de fichas hexagonales para Android (PWA). Cada jugador protege su Perla y gana quien rodee la del rival por los 6 lados. Las reglas completas están en la app, en «Cómo se juega».

## Modos

- **2 jugadores** en el mismo teléfono.
- **Contra la IA**, en 3 niveles (la IA corre en un Web Worker y no bloquea la pantalla).
- **Online** entre dos teléfonos: uno crea la partida y comparte un código de 5 letras, y el otro se une con ese código. Usa WebRTC con PeerJS, cuyo servidor público solo sirve para que los teléfonos se encuentren.

## Probar en el PC

```powershell
python -m http.server 8765 --directory arrecife
```

Después abre http://localhost:8765.

## Instalar en Android

Para instalarla como app (icono propio, pantalla completa y sin conexión) hay que servirla por **HTTPS**. La forma más sencilla es GitHub Pages:

1. Sube el contenido de esta carpeta a un repositorio de GitHub.
2. En Settings → Pages, elige la rama `main` y la carpeta raíz.
3. Abre la URL `https://<usuario>.github.io/<repo>/` en Chrome para Android.
4. En el menú ⋮, elige **Añadir a pantalla de inicio** o **Instalar app**.

Si más adelante quieres un APK para la Play Store, esta misma PWA se puede empaquetar con Bubblewrap (Trusted Web Activity).

## Archivos

| Archivo | Qué hace |
|---|---|
| `js/game.js` | Motor de reglas: movimientos legales, colocación, victoria |
| `js/ai.js` | IA: negamax con poda alfa-beta y profundización iterativa |
| `js/app.js` | Interfaz, gestos táctiles (arrastrar y pellizcar) y modos de juego |
| `js/net.js` | Conexión online con PeerJS |
| `sw.js`, `manifest.webmanifest` | PWA: instalación y juego sin conexión |

Si cambias archivos, sube la versión de `CACHE` en `sw.js` para que los teléfonos descarguen la nueva versión.
