# Escribiendo mi historia

Una máquina de escribir en el navegador para escribir libros, memorias y novelas.

- Una máquina de escribir clásica dibujada en la pantalla: carro y rodillo que se desplazan con la hoja, palanca de retorno, regla de columnas, cinta bicolor, bobinas y teclado de teclas redondas que se hunden al escribir (y se pueden pulsar con el ratón).
- Aspecto de época: papel envejecido con fibras, manchas de óxido y un pliegue; esmalte negro gastado y arañado; cromo deslustrado; teclas de cristal amarilleadas; tinta irregular que se funde con el papel; escritorio de madera.
- Botón con una máquina de escribir en la barra superior para activar o quitar el sonido.
- Sonido suave de teclas, campanilla al final de la línea y retorno de carro, todo generado en el navegador sin archivos de audio.
- El carro se mueve. La hoja se desplaza con cada letra y cada letra queda con un golpe de tinta ligeramente distinto.
- Hojas de 60 columnas por 30 líneas. Cuando una se llena, la máquina mete una nueva.
- **Skins**: Clásica (de época), Minimalista (la primera versión), Portátil años 60 (verde menta) y Nocturna.
- **Plantillas**: diario, carta, memorias, novela o cuento, guion, poema, receta, lista e invitación, con la fecha de hoy. En las listas, Intro continúa sola la viñeta, el número o la casilla.
- Varios manuscritos en una biblioteca, con guardado automático.
- Vista **Leer** para ver todas las hojas e imprimir o guardar como PDF.
- Vista **Corregir** para arreglar cualquier parte del texto.
- **Modo purista** (no se puede borrar) y cinta negra, azul, roja o sepia.
- Zoom − / + para agrandar o reducir la hoja (se recuerda la próxima vez).
- Funciona en el móvil.

## Publicar en GitHub Pages

### Opción A: desde la web de GitHub (sin instalar nada)

1. Entra en <https://github.com/new> y crea un repositorio **público**, por ejemplo `escribiendo-mi-historia`.
2. En el repositorio nuevo pulsa **Add file → Upload files** y arrastra `index.html`, `styles.css`, `app.js`, `README.md` **y la carpeta `img`** (con las texturas del papel, la madera y la máquina). Pulsa **Commit changes**.
3. Ve a **Settings → Pages**. En *Build and deployment* elige **Source: Deploy from a branch**, rama **main** y carpeta **/ (root)**. Pulsa **Save**.
4. Espera uno o dos minutos. Tu web estará en:
   `https://TU-USUARIO.github.io/escribiendo-mi-historia/`

### Opción B: con git

```bash
cd escribiendo-mi-historia
git init
git add .
git commit -m "Escribiendo mi historia: primera versión"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/escribiendo-mi-historia.git
git push -u origin main
```

Después activa Pages como en el paso 3 de la opción A.

## Dónde se guardan los textos

Cada persona escribe en **su propio navegador**: los textos se guardan en el `localStorage` de ese navegador y no se envían a ningún servidor. Por eso:

- Si alguien borra los datos del navegador, pierde lo que no haya respaldado. Desde **Biblioteca → Copia de seguridad (.json)** se descarga todo.
- Para seguir escribiendo en otro equipo: hacer una copia en uno e importarla en el otro.

Si en el futuro quieres cuentas de usuario, sincronizar entre dispositivos o que la gente publique y comparta sus libros, hará falta un servicio con base de datos (por ejemplo Supabase o Firebase), porque GitHub Pages solo sirve archivos estáticos.

## Atajos

| Tecla | Acción |
|---|---|
| Intro | Retorno de carro |
| Ctrl/⌘ + Intro | Saca la hoja (salto de página o capítulo nuevo) |
| Tab | Tabulador |
| Retroceso | Borra la última letra (salvo en modo purista) |
| Ctrl/⌘ + S | Guarda ahora |

## Personalizar

En `app.js`, al principio:

```js
const COLS = 60;   // columnas por línea
const LINES = 30;  // líneas por hoja
```

Si cambias `COLS`, cambia también `60ch` en `styles.css` (clases `.paper` y `.page`).
