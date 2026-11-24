# Cocos Challenge — Backend

API serverless para el [challenge de Cocos](CHALLENGE.md). Tiene cuatro endpoints:

- consultar el portfolio de un usuario
- buscar activos
- enviar órdenes al mercado
- cancelarlas

Stack:

- **Serverless Framework v3**, con AWS Lambda y API Gateway HTTP API
- **TypeScript**, **Middy 7**, **zod**
- **TypeORM** sobre **Postgres**
- Tests con **Vitest** y **Testcontainers**

## Decisiones principales

Cada una está explicada en detalle más abajo.

- **AWS Lambda con Middy en lugar de Express o NestJS:** escala sola y se paga por uso. Serverless Framework v3, porque la v4 es paga para empresas grandes; más adelante se puede pasar a CDK o SAM sin tocar el código. Ver [Decisiones de diseño](#decisiones-de-diseño).
- **Saldos y posiciones derivados de `orders`**, como pide el enunciado. Los saldos se suman en SQL, y las posiciones se valúan por costo promedio ponderado.
- **Las órdenes LIMIT abiertas reservan saldo**: pesos en las compras, acciones en las ventas. Cancelarlas lo libera.
- **Cada orden bloquea la fila de su usuario** (`SELECT … FOR UPDATE`), así que dos órdenes simultáneas no pueden gastar el mismo saldo. Los timeouts de Postgres evitan que una transacción trabada retenga el lock.
- **Una orden REJECTED responde 201**, porque se crea y se guarda igual. El motivo viene en `rejectionReason`.
- **Plata en `decimal.js`**, redondeada a 2 decimales recién al serializar.
- **El usuario viaja en `Authorization: Bearer <userId>`.** No es autenticación, que el enunciado no pide. Ver [El header `Authorization`](#el-header-authorization).
- **La base no se modificó.** Los índices son migraciones opcionales. Ver [Cambios en la base de datos](#cambios-en-la-base-de-datos).

## Cómo correrlo

Requisitos:

- Node 24.22, el de `.nvmrc` y el runtime de la Lambda. Alcanza con Node 22.22 o posterior, el mínimo que pide Testcontainers.
- Yarn 1.22.
- Docker, para la base local y los tests funcionales.

```bash
nvm use
yarn install
cp .env.example .env      # DATABASE_URL apunta a la base local
yarn db:up                # Postgres en Docker, cargado con db/database.sql
yarn dev                  # API local en http://localhost:3000 (serverless-offline)
```

Al arrancar, Serverless muestra `Warning: Invalid configuration encountered`. Es esperable: el schema de configuración de v3 no conoce el runtime `nodejs24.x`, que Lambda sí soporta (ver [Decisiones de diseño](#decisiones-de-diseño)).

El portfolio y las órdenes piden el header `Authorization: Bearer <userId>`, que dice de qué usuario es el request. **No es autenticación**: ver [El header `Authorization`](#el-header-authorization).

```bash
curl -H 'Authorization: Bearer 1' http://localhost:3000/portfolio
```

En [requests.http](requests.http) hay ejemplos de cada endpoint listos para ejecutar (extensión REST Client de VS Code).

| Script            | Qué hace                                                          |
| ----------------- | ----------------------------------------------------------------- |
| `yarn dev`        | Levanta la API local con serverless-offline                       |
| `yarn test`       | Tests unitarios (sin base de datos)                               |
| `yarn test:e2e`   | Tests funcionales contra un Postgres efímero (requiere Docker)    |
| `yarn test:all`   | Ambos                                                             |
| `yarn lint`       | ESLint (`yarn typecheck` para `tsc`, `yarn format` Prettier)      |
| `yarn db:up`      | Levanta la base local en Docker y espera a que esté lista         |
| `yarn db:down`    | Apaga la base local (los datos quedan en el volumen)              |
| `yarn db:reset`   | Borra la base local y la vuelve a cargar desde `database.sql`     |
| `yarn db:migrate` | Aplica los índices opcionales de `db/migrations` a `DATABASE_URL` |
| `yarn package`    | Empaqueta las Lambdas (esbuild) sin deployar                      |

### Base de datos

La API usa la base de `DATABASE_URL`, que se lee del entorno o de `.env`.

- **Local, en Docker** (la de `.env.example`): `yarn db:up` levanta un `postgres:16-alpine` ([compose.yaml](compose.yaml)), el mismo que usan los tests, en `127.0.0.1:5432`.
  - La primera vez carga [db/database.sql](db/database.sql). Los datos quedan en un volumen, así que se conservan entre `db:down` y `db:up`.
  - `yarn db:reset` borra el volumen y vuelve al seed, por ejemplo después de probar órdenes.
  - Igual que la base compartida, no trae las migraciones opcionales. Se aplican con `yarn db:migrate`, y así se pueden probar antes de correrlas allá.
- **Otra base**: poner su connection string en el `DATABASE_URL` de `.env`. El SSL va en la URL (p. ej. `?sslmode=verify-full`; con `require`, `pg` avisa que en v9 va a dejar de validar el certificado). La base tiene que tener el schema y los datos de `database.sql`.
  - También se puede pasar sin tocar `.env`: `DATABASE_URL=postgres://… yarn dev`. La variable del entorno tiene prioridad sobre el archivo, también en `db:migrate`.

## Endpoints

### El header `Authorization`

El portfolio y las órdenes son siempre del usuario que hace el request. Ese usuario se indica en el header `Authorization`, en el lugar donde iría un JWT:

```http
Authorization: Bearer 1
```

> **Esto no es autenticación.** El enunciado dice que no hace falta implementarla, así que el "token" es directamente el id del usuario y la API no verifica nada: cualquier cliente puede actuar como cualquier usuario. El id va en este header para que la API ya tenga la forma que tendría con autenticación.

Reglas:

- Ningún endpoint recibe el usuario en el path ni en el body. Si el body de `POST /orders` trae `userId`, responde 400.
- Sin el header, o con un valor que no sea `Bearer <id>` (un entero positivo), responde **401**, antes de validar el resto del request.
- Si el id no es de ningún usuario, el portfolio y `POST /orders` responden 404. Con autenticación real no pasaría, porque el token sería de un usuario existente.
- Solo se pueden cancelar órdenes propias: la de otro usuario responde 404, igual que una que no existe.
- La búsqueda de activos no necesita usuario.

Cómo está hecho:

- El middleware `identifyCaller` ([src/lib/auth.ts](src/lib/auth.ts)) lee el header y deja el usuario en `event.caller`.
- Los endpoints que actúan por un usuario lo agregan a la cadena Middy de su `lambda.ts`, antes de parsear y validar el request (ver [Cadena de Middy](#cadena-de-middy)). Si falta, el handler no compila, porque pide `event.caller`.
- Los handlers toman el usuario de `event.caller.userId`: con él arman el portfolio, crean la orden o buscan la orden a cancelar entre las suyas.

**Para agregar autenticación** solo cambia `identifyCaller`: en lugar de confiar en el id del header, toma el usuario de un JWT verificado. Por ejemplo, un authorizer de API Gateway valida el token antes de invocar la Lambda, y el middleware lee el usuario que el authorizer deja en el evento. Los handlers y los clientes no cambian: los clientes siguen mandando el mismo header, ahora con un token de verdad.

### `GET /portfolio`

Devuelve el valor total de la cuenta, los pesos disponibles para operar y las posiciones del usuario del header `Authorization`. Con el seed, el usuario 1 (`Authorization: Bearer 1`) da:

```json
{
  "userId": 1,
  "accountNumber": "10001",
  "totalAccountValue": 904784,
  "cashBalance": 753000,
  "availableCash": 627500,
  "positions": [
    {
      "instrumentId": 47,
      "ticker": "PAMP",
      "name": "Pampa Holding S.A.",
      "quantity": 40,
      "lastPrice": 925.85,
      "averageCost": 930,
      "marketValue": 37034,
      "totalReturnPercent": -0.45,
      "dailyReturnPercent": 0.44
    }
  ]
}
```

En el ejemplo se omite la posición de METR.

- `cashBalance`: los pesos de la cuenta.
- `availableCash`: lo que se puede usar para operar, o sea el saldo menos lo reservado por órdenes de compra abiertas.
- `totalAccountValue`: `cashBalance` más el valor de mercado de las posiciones.
- `totalReturnPercent`: el rendimiento contra el costo promedio.
- `dailyReturnPercent`: `close` contra `previousClose`.
- Sin el header `Authorization`: 401. Si el usuario no existe: 404.

### `GET /instruments/search?q=…&limit=…`

Busca por ticker y/o nombre. Cada término de `q` tiene que aparecer en el ticker o en el nombre del activo. Por ejemplo, `ggal`, `galicia` y `grupo gal` encuentran GGAL.

- No distingue mayúsculas ni acentos: `rio` encuentra "Molinos Río de la Plata".
- Excluye el peso (ARS).
- Orden: primero el ticker exacto, después los tickers que empiezan con el término, después alfabético.
- El último precio y el retorno diario salen de la misma consulta que usa el portfolio.
- `limit` es opcional: 20 por defecto, máximo 50.

```json
{
  "results": [
    {
      "id": 34,
      "ticker": "GGAL",
      "name": "Grupo Financiero Galicia",
      "type": "ACCIONES",
      "lastPrice": 885.8,
      "dailyReturnPercent": -3.48
    }
  ]
}
```

### `POST /orders`

Envía una orden del usuario del header `Authorization`. El body no lleva `userId`:

```json
{ "instrumentId": 47, "side": "BUY", "type": "LIMIT", "price": 900, "size": 20 }
```

| Campo                 | Detalle                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| `side`                | `BUY` o `SELL`                                                                       |
| `type`                | `MARKET` (se ejecuta al último `close`, no acepta `price`) o `LIMIT` (exige `price`) |
| `size` **o** `amount` | Exactamente uno: cantidad de acciones o monto en pesos                               |
| `price`               | Solo en `LIMIT`. Positivo y con 2 decimales como máximo                              |

Con `amount` se envían las acciones enteras que alcanza a comprar ese monto: `floor(amount / precio)`.

Respuesta: **201** con la orden creada.

```json
{
  "id": 12,
  "userId": 1,
  "instrumentId": 47,
  "side": "BUY",
  "type": "MARKET",
  "size": 10,
  "price": 925.85,
  "status": "FILLED",
  "datetime": "2026-11-24T13:29:08.371Z",
  "rejectionReason": null
}
```

Status de la orden:

- `FILLED`: MARKET ejecutada.
- `NEW`: LIMIT pendiente.
- `REJECTED`: también responde 201, porque la orden se crea y se guarda igual. El motivo viene en `rejectionReason`:

  | Motivo                | Cuándo                                                |
  | --------------------- | ----------------------------------------------------- |
  | `INSUFFICIENT_FUNDS`  | La compra supera los pesos disponibles                |
  | `INSUFFICIENT_SHARES` | La venta supera las acciones disponibles              |
  | `AMOUNT_TOO_LOW`      | El `amount` no alcanza para una acción                |
  | `NO_MARKET_PRICE`     | Una MARKET sobre un activo sin marketdata (PGR, IRCP) |

Errores, que no guardan nada:

| Código | Cuándo                                                    |
| ------ | --------------------------------------------------------- |
| 400    | Validación (con `details` campo por campo) u operar ARS   |
| 401    | Falta el header `Authorization` o no es `Bearer <userId>` |
| 404    | No existe el usuario o el instrumento                     |
| 415    | El body no es `application/json`                          |
| 422    | El JSON está mal formado                                  |

415 y 422 son las respuestas estándar de Middy.

### `POST /orders/{orderId}/cancel`

Pasa una orden `NEW` del usuario del header `Authorization` a `CANCELLED` y libera su reserva.

- 200 con la orden.
- 409 si la orden no está en `NEW`.
- 404 si no existe o es de otro usuario. Las dos se responden igual, para que un id no revele las órdenes de otros.
- 401 sin el header `Authorization`.

## Arquitectura

```
src/
  functions/
    create-order/          una carpeta por Lambda (también get-portfolio, search-instruments, cancel-order)
      function.yml         definición de Serverless: lambda.handler y el evento httpApi
      schema.ts            requestSchemas: los schemas zod del request (path, query o body), si hay algo que validar
      handler.ts           export default handler(evento, context): lo que hace el endpoint; los repositorios le llegan en el context
      handler.test.ts      unit test del handler, con fakes en lugar de los repositorios
      lambda.ts            entrypoint y composition root: exporta `handler`, el de handler.ts dentro de su cadena Middy y con las implementaciones reales
  domain/        reglas de negocio puras, agrupadas por concepto:
    order.ts           vocabulario de órdenes, evaluateOrder, sharesForAmount, canCancel
    instrument.ts      InstrumentType, isTradable (ARS no se opera)
    market-price.ts    MarketPrice, retorno diario
    portfolio.ts       tenencias por costo promedio y su valuación
  db/            persistencia (infraestructura)
    data-source.ts     DataSource cacheado por contenedor, beginTransaction, withManager
    entities/          EntitySchemas de TypeORM sobre las tablas existentes
    repositories/      SQL / TypeORM por tabla; reciben el EntityManager de la transacción
    limits.ts          límites de las columnas (INT, NUMERIC(10, 2))
  lib/           middlewares propios (identifyCaller, zodValidator, contextInjector, jsonErrorHandler), piezas de schema compartidas (idPathParam), respuestas JSON (json, toOrderResponse), redondeo
db/              database.sql original + migraciones opcionales
test/            tests funcionales (Testcontainers)
```

`serverless.yml` incluye el `function.yml` de cada carpeta con `${file(...)}`, así todo lo de una función vive junto.

Los imports usan aliases: `@/` apunta a `src/` y `@test/` a `test/`. Se definen en los `paths` de `tsconfig.json`, que también leen esbuild (al bundlear) y Vitest (`resolve.tsconfigPaths`). ESLint rechaza los imports `../`; los de la misma carpeta (`./handler`) quedan relativos.

El estilo es funcional: funciones y `type`, sin clases ni herencia. En vez de `interface … extends` se usan intersecciones (`OrderResponse & { rejectionReason }`). ESLint exige `type` en lugar de `interface` (`consistent-type-definitions`); la única excepción es la que extiende el `ProvidedContext` de Vitest en los tests, porque eso necesita declaration merging.

Las capas son dos: el `handler` de cada función y los repositorios de `db/`. Las reglas de negocio (cuándo se rechaza, se ejecuta o se cancela una orden, qué se puede operar, cómo se valúa una posición) están en `domain/`: son funciones puras, sin I/O ni TypeORM, con tests unitarios. El handler orquesta: busca los datos con los repositorios, les aplica esas reglas, persiste el resultado y arma la respuesta. Es el patrón _functional core, imperative shell_: `domain/` es el núcleo puro, y el handler es la cáscara que hace el I/O.

No hay una capa de servicios entre el handler y los repositorios.

- **Un solo caller:** cada caso de uso lo usa un solo endpoint, porque hay una Lambda por endpoint.
- **Middy ya resuelve lo HTTP:** identifica al usuario, valida el request y traduce los errores. Un servicio solo recibiría los argumentos del handler y le devolvería el resultado.
- **Si aparece otro trigger** (una cola, un job) que necesite el mismo caso de uso, se extrae de su handler.

### Inyección de dependencias por el `context`

El handler no importa la implementación de los repositorios: la toma del `context` de Lambda. Ahí la deja el middleware `contextInjector(dependencias)` ([src/lib/context-injector.ts](src/lib/context-injector.ts)), que en el `before` copia las dependencias al `context`.

```ts
// src/functions/cancel-order/handler.ts
const handler = async (event: CallerEvent<typeof requestSchemas>, context: Dependencies) => {
  const { beginTransaction, lockOrder, updateOrderStatus } = context;
  // ...
};
```

- **Handler**: el export default de `handler.ts`, con la firma de cualquier handler de Lambda: `(event, context)`. `lambda.ts` lo importa como `lambdaHandler`, el nombre que usa la documentación de Middy, y lo pone al final de su cadena. El resultado se exporta como `handler`, que es lo que AWS invoca (`lambda.handler` en `function.yml`).
- **Tipos**: `contextInjector` le suma al `context` de la cadena el tipo de lo que inyecta, como `identifyCaller` le suma `caller` al evento. Si en un `lambda.ts` falta el `contextInjector`, o le falta una dependencia, el handler no compila.
- **Solo tipos de la persistencia**: un `handler.ts` solo importa _tipos_ de los repositorios y de `db/data-source`, así que no depende en runtime de TypeORM ni de Postgres. ESLint lo hace cumplir.
  - En un `handler.ts` es un error importar código de `db/` (salvo las constantes de `limits.ts`), de TypeORM o de `pg`.
  - También es un error importar otra función. Lo compartido va en `domain/`, `db/` o `lib/`, como `toOrderResponse`, que usan crear y cancelar.
- **Errores**: el handler lanza `createError(404, mensaje)` de `@middy/util`, igual que los middlewares (`identifyCaller` con el 401, `zodValidator` con el 400). `jsonErrorHandler` ([src/lib/errors.ts](src/lib/errors.ts)) responde esos errores con su status y su mensaje. Cualquier otro error se loguea y se responde como un 500 genérico, sin el detalle.
- **Contratos**: lo que recibe el handler lo define su `schema.ts`, como `CreateOrderInput`, y el schema de zod produce exactamente ese tipo. Lo que responde lo define el handler (`CreateOrderResponse`, `Portfolio`), y los tests e2e lo importan de ahí.
- **Acceso a la base**: `beginTransaction` y `withManager` ([src/db/data-source.ts](src/db/data-source.ts)) se inyectan como cualquier otra dependencia. Los unit tests le pasan al handler un `context` con fakes, que ejecutan el trabajo sin base de datos.
- **Composition root**: el único lugar que conoce las implementaciones reales es el `lambda.ts` de cada función.
  - Arma el objeto de dependencias una vez por contenedor, al cargar el módulo, y `contextInjector` lo copia al `context` en cada invocación.
  - Ahí también se arma la cadena Middy del endpoint.
  - Cada bundle incluye solo lo que esa Lambda usa.

```ts
// src/functions/create-order/lambda.ts
const dependencies = {
  beginTransaction,
  lockUser,
  findInstrumentById,
  getLatestPrice,
  getCashBalance,
  getShareBalance,
  insertOrder,
};

export const handler = middy()
  .use(doNotWaitForEmptyEventLoop())
  .use(httpHeaderNormalizer())
  .use(identifyCaller())
  .use(httpJsonBodyParser())
  .use(zodValidator(requestSchemas))
  .use(contextInjector(dependencies))
  .use(jsonErrorHandler())
  .handler(lambdaHandler);
```

### Cadena de Middy

No hay un wrapper compartido: cada `lambda.ts` arma su propia cadena, con los middlewares que usa ese endpoint y en este orden.

| Middleware                         | Para qué                                                    | Portfolio | Búsqueda | Crear orden | Cancelar |
| ---------------------------------- | ----------------------------------------------------------- | :-------: | :------: | :---------: | :------: |
| `do-not-wait-for-empty-event-loop` | No esperar a que cierren los sockets del pool de la base    |     ✓     |    ✓     |      ✓      |    ✓     |
| `http-header-normalizer`           | Pasar los headers a minúscula, como espera `identifyCaller` |     ✓     |          |      ✓      |    ✓     |
| `identifyCaller`                   | El usuario del header `Authorization`, o 401                |     ✓     |          |      ✓      |    ✓     |
| `http-json-body-parser`            | Parsear el body: 415 si no es JSON, 422 si está mal formado |           |          |      ✓      |          |
| `zodValidator`                     | Validar y parsear path, query y body con `schema.ts`, o 400 |           |    ✓     |      ✓      |    ✓     |
| `contextInjector`                  | Dejar las dependencias del handler en el `context`          |     ✓     |    ✓     |      ✓      |    ✓     |
| `jsonErrorHandler`                 | Responder los errores como JSON                             |     ✓     |    ✓     |      ✓      |    ✓     |

El orden importa:

- `identifyCaller` va antes del body parser y del validador: un request sin usuario recibe 401 antes que cualquier otro 4xx.
- `jsonErrorHandler` va último porque Middy corre los `onError` en orden inverso, así que es el primero en ver un error.

La cadena termina en `.handler(...)`, y Middy le pasa al handler el evento y el `context` con lo que fueron agregando los middlewares. Si en un `lambda.ts` falta `identifyCaller`, `zodValidator` o `contextInjector`, el handler no compila, porque espera `event.caller`, el request ya validado o sus dependencias en el `context`.

## Decisiones de diseño

- **Lambda en lugar de un servidor con Express o NestJS.** Elegí AWS Lambda detrás de API Gateway porque escala sola y se paga por uso.
  - Cada contenedor atiende un request a la vez, y AWS levanta más cuando sube el tráfico: no hay servidores que dimensionar ni administrar.
  - Se paga por invocación y por tiempo de ejecución: sin tráfico, no cuesta nada.
  - Middy cumple el rol del framework web: parsea y valida el request, y traduce los errores a respuestas HTTP (ver [Cadena de Middy](#cadena-de-middy)).
  - Escalar por contenedores tiene un costo: cada uno abre sus propias conexiones a Postgres. Por eso el pool es chico, y con tráfico real va RDS Proxy (ver _Conexión a la base desde Lambda_). También están los cold starts.
- **Serverless Framework v3, con una Lambda por endpoint.** Cada función se empaqueta por separado con esbuild (`package.individually`).
  - v3 es la última versión gratuita para cualquier empresa. La v4 pide login a todos y una licencia paga a las organizaciones que facturan más de USD 2M por año.
  - El código no depende de Serverless: los handlers son handlers de Lambda comunes. Pasar a CDK o SAM es reescribir `serverless.yml` y los `function.yml`, y reemplazar serverless-offline y serverless-esbuild por lo que traen esas herramientas (`sam local`, su bundling con esbuild). El código no cambia.
  - Con v3 corresponde `serverless-offline@13`, porque la 14 exige Serverless v4.
  - v3 no se actualiza para los runtimes nuevos: su schema de configuración no conoce `nodejs24.x` y lo reporta como warning. El runtime funciona en Lambda.
- **Transacciones con `try/catch/finally`.** El handler abre la transacción con `beginTransaction()` y consulta con `tx.manager`. Hace `tx.commit()` al final del `try`, `tx.rollback()` en el `catch` y `tx.release()` en el `finally`, que devuelve la conexión al pool.
  - `rollback` nunca tira error, así que el `catch` siempre puede llamarlo. Si ya hubo commit no hace nada. Si falla (porque se cortó la conexión), lo loguea en lugar de propagarlo: si lo propagara, reemplazaría al error que llevó al `catch`, que es el que importa.
  - No es un middleware de Middy: abrir en `before` y cerrar en `after`/`onError` deja la conexión abierta, con sus locks, cuando un middleware corta la cadena.
  - Ni el `finally` ni un middleware cierran una transacción trabada en un query. Si Middy responde por timeout (unos milisegundos antes que Lambda), el handler sigue esperando y Lambda lo congela, `finally` incluido. Eso lo cortan los timeouts de Postgres (ver _Conexión a la base desde Lambda_).
  - Los unit tests verifican cómo termina cada handler: commit cuando todo sale bien, rollback cuando falla y release en los dos casos.
- **`vite` en las devDependencies**, aunque el código no lo importa: Vitest lo pide como peer dependency, y Yarn, a diferencia de npm, no lo instala solo.
- **Validación con zod.**
  - El body de `POST /orders` es una unión discriminada por `type`: TypeScript sabe que `price` existe solo en las LIMIT, y una MARKET con `price` se rechaza por tener una clave desconocida.
  - El validador reemplaza cada parte del evento por su valor ya parseado, igual que hace `http-json-body-parser` con el body. Junta todos los errores en un único 400.
  - El schema de `POST /orders` no solo valida: transforma el body en el input del handler (`CreateOrderInput`). La plata ya llega como `Decimal`, y la cantidad como `{ size }` o `{ amount }`, nunca las dos. El handler no tiene que volver a chequear nada de eso.
- **TypeORM con `EntitySchema` en vez de decoradores.** esbuild y Vitest no emiten metadata de decoradores, así que todas las columnas declaran su tipo.
  - Las entidades están en `src/db/entities/`, junto al resto de la persistencia, porque son mapeos de tablas y no entidades de dominio.
  - `marketdata` no tiene entidad: solo se lee, siempre con SQL agregado.
  - Los saldos y la búsqueda son SQL agregado vía `manager.query`, más claro que el QueryBuilder para estas consultas.
  - El bundle define `APP_ROOT_PATH` porque `app-root-path`, una dependencia de TypeORM, falla al inferir la raíz de la app una vez bundleado.
- **Conexión a la base desde Lambda.**
  - El `DataSource` se inicializa una vez por contenedor y se reutiliza entre invocaciones.
  - El pool es chico (2 conexiones): Lambda escala por contenedores, no por conexiones.
  - `doNotWaitForEmptyEventLoop` evita que los sockets abiertos del pool demoren la respuesta.
  - Postgres corta lo que se traba, siempre antes de los 10 s de timeout de la Lambda ([data-source.ts](src/db/data-source.ts)):
    - `lock_timeout` de 3 s: una orden espera el lock del usuario como mucho 3 s. Si no lo consigue, responde 500 y no guarda nada.
    - `statement_timeout` de 5 s, para cualquier query.
    - `idle_in_transaction_session_timeout` de 5 s: si Lambda congela un handler con la transacción abierta, Postgres cierra la sesión y suelta sus locks. Al descongelarse, TypeORM descarta esa conexión rota y el contenedor sigue atendiendo.
  - Con tráfico real convendría poner RDS Proxy o PgBouncer delante.
- **Plata con `decimal.js`.** Los `NUMERIC` llegan del driver como string y se convierten a `Decimal`. Para `orders.price` lo hace un transformer de columna, así que la entidad ya expone un `Decimal`. Todas las cuentas se hacen en decimal, y se redondea a 2 decimales (half-up) recién al serializar.
- **Fechas en UTC.** `orders.datetime` es un `TIMESTAMP` sin zona horaria.
  - Postgres lo escribe con `now() AT TIME ZONE 'UTC'`, y se lee también como UTC.
  - Así no depende de la zona horaria del proceso: Lambda corre en UTC, una máquina local en Buenos Aires no.

## Reglas de negocio y supuestos

**Saldos.** Se calculan con todas las órdenes del usuario, usando `size`.

- `cashBalance` = Σ de las órdenes FILLED:
  - CASH_IN suma `size` y CASH_OUT lo resta (para ARS, `size` son pesos);
  - SELL suma `size × price`;
  - BUY resta `size × price`.
- `availableCash` = `cashBalance` − Σ `size × price` de las compras en `NEW`.
- Acciones disponibles = compras FILLED − ventas FILLED − ventas en `NEW`.

Estos saldos se suman en SQL ([balance.repository.ts](src/db/repositories/balance.repository.ts)), para que validar una orden no tenga que cargar todo el historial. La tenencia también la calcula el dominio (`computeHoldings`), porque el portfolio necesita el costo promedio. Para que las dos cuentas no se desfasen, [test/holdings.e2e.test.ts](test/holdings.e2e.test.ts) las compara.

**Las órdenes abiertas reservan saldo.** Sin la reserva, se podría mandar una LIMIT tras otra con los mismos pesos. Al cancelar la orden, la reserva se libera.

**Posiciones** (con órdenes FILLED, por costo promedio ponderado).

- Las órdenes se recorren en orden cronológico. Las compras suben el costo y las ventas sacan acciones al costo promedio vigente, sin moverlo.
- Rendimiento total = (valor de mercado − costo de la tenencia) / costo.
- Rendimiento diario = (`close` − `previousClose`) / `previousClose`, como pide el enunciado.
- Una posición sin marketdata se valúa al costo, con precio y rendimientos en `null`.
- Una operación FILLED sin precio se trata como dato corrupto: el portfolio y el envío de órdenes fallan (500) en lugar de valuarla a costo cero o dejarla afuera del saldo.

**Precio y tamaño de una orden.**

- Una MARKET usa el `close` del último día de `marketdata`; una LIMIT usa el precio enviado.
- Con `amount` se truncan las acciones, porque no se admiten fracciones.

**Concurrencia.** Crear una orden abre una transacción que primero hace `SELECT … FOR UPDATE` sobre la fila del usuario.

- Dos órdenes simultáneas del mismo usuario se ejecutan una después de la otra, así que no pueden gastar los mismos pesos ni las mismas acciones.
- Hay un test que lo demuestra: falla si se quita el lock.
- La espera tiene límite: si otra transacción retiene el lock más de 3 s (`lock_timeout`), la orden responde 500 y no se guarda. También tiene su test.
- La cancelación bloquea la fila de la orden.

**El motivo del rechazo no se persiste.** Guardarlo exigiría una columna nueva, y la base es compartida. Ver [Posibles mejoras](#posibles-mejoras).

**Transferencias.** CASH_IN y CASH_OUT no tienen endpoint: el enunciado no lo pide. Igual se tienen en cuenta en los saldos.

**Sin autenticación**, como indica el enunciado. El usuario de cada request viaja en el header `Authorization: Bearer <userId>` y no se verifica: ver [El header `Authorization`](#el-header-authorization).

## Inconsistencias encontradas en el enunciado y los datos

- `marketdata` tiene una columna `date` y no `datetime`.
- Las columnas se crearon sin comillas, así que Postgres las guarda en minúscula (`instrumentid`, `previousclose`). Las entidades las mapean explícitamente.
- **El seed tiene una venta en exceso**: el usuario 1 compró 20 BMA y vendió 30, ambas FILLED.
  - Las posiciones con cantidad ≤ 0 no se muestran.
  - El cash sí refleja esa venta, porque así lo dicen las órdenes.
  - Con las validaciones actuales no puede volver a pasar.
- PGR (id 3) e IRCP (id 10) no tienen marketdata.
- `price` es `NUMERIC(10, 2)`, pero algunos inserts traen más decimales (`1047.16600000`). Postgres los redondea.

## Cambios en la base de datos

No se modificaron tablas ni datos: la API funciona sobre `database.sql` tal cual está. Las migraciones son **opcionales**, porque la base es compartida. Son idempotentes (`IF NOT EXISTS`) y se aplican con `yarn db:migrate`:

- [001_indexes.sql](db/migrations/001_indexes.sql)
  - `orders (userid, instrumentid, status)`: todas las consultas de saldos y posiciones filtran por usuario y después por instrumento y estado.
  - `marketdata (instrumentid, date DESC)`: sirve para "el último precio por instrumento".
- [002_search_trgm.sql](db/migrations/002_search_trgm.sql)
  - Índices GIN de trigramas sobre la expresión de búsqueda normalizada. Un B-tree no sirve para `LIKE '%término%'`.
  - Requiere la extensión `pg_trgm`, que puede necesitar permisos elevados; por eso está separada de 001.

Los tests aplican las dos migraciones sobre la base efímera.

## Tests

**Unitarios** (`yarn test`), sin base de datos:

- Las reglas puras de `domain/`:
  - costo promedio con compras, ventas parciales, cierre y reapertura, y venta en exceso;
  - valuación;
  - tamaño por monto;
  - cada motivo de rechazo;
  - qué órdenes se pueden cancelar, qué instrumentos se pueden operar y el retorno diario.
- El middleware `identifyCaller` ([src/lib/auth.test.ts](src/lib/auth.test.ts)): qué valores del header `Authorization` acepta y cuáles responden 401.
- Los handlers, cada uno con su `handler.test.ts`.
  - Llaman a `handler(evento, context)` con un `context` de fakes en lugar de los repositorios y de `beginTransaction`. No usan `vi.mock` ni base de datos: para eso se inyectan las dependencias.
  - El evento es el que deja la cadena Middy: con `event.caller` y con el request parseado por el `schema.ts` de la función.
  - Cubren la respuesta, los rechazos y los errores que lanza cada handler.

**Funcionales** (`yarn test:e2e`):

- Testcontainers levanta un `postgres:16-alpine`, carga `database.sql` y las migraciones, y guarda una copia de `orders`.
- Antes de cada test, `orders` vuelve al seed.
- Cada test invoca el `handler` exportado por cada `lambda.ts` (con las dependencias reales) usando eventos de API Gateway v2, así que recorre toda la cadena: Middy, zod, el handler, SQL y Postgres. Ahí se prueban también el 401, la validación y la traducción de errores a JSON de cada endpoint.

El envío de órdenes ([test/create-order.e2e.test.ts](test/create-order.e2e.test.ts)) cubre:

- MARKET por cantidad y por monto, compras y ventas.
- LIMIT y sus reservas de pesos y de acciones.
- Cada motivo de rechazo, verificando que la orden quede guardada como `REJECTED`.
- Los errores de validación (incluido un `userId` en el body), 401, 404, 415 y 422.
- Dos órdenes concurrentes que no pueden gastar los mismos pesos.
- Una orden que no consigue el lock del usuario en 3 s: responde 500 sin guardarse.
- Una transacción que queda inactiva con el lock, como la de una Lambda congelada: Postgres la corta a los 5 s, la orden siguiente se ejecuta y el proceso no se cae. Su rollback falla y lo loguea, sin tirar error.

También hay tests de portfolio, búsqueda y cancelación (incluida la de una orden de otro usuario), y uno que verifica que la tenencia calculada en SQL coincide con la del dominio.

## Deploy

```bash
yarn deploy --stage dev    # requiere credenciales de AWS
```

- `DATABASE_URL` se toma del entorno o de `.env`. Si falta, Serverless no empaqueta ni deploya, así que no puede salir una Lambda sin base.
- Para un ambiente real conviene leerla de SSM, por ejemplo `${ssm:/cocos-challenge/${sls:stage}/database-url}`.
- La base tiene que ser accesible desde Lambda.

## Posibles mejoras

- Persistir el motivo de rechazo: una columna `rejection_reason` en `orders`.
- Una clave de idempotencia en `POST /orders`, para que un reintento del cliente no duplique la orden.
- Autenticación real: verificar un JWT (por ejemplo, con un authorizer de API Gateway) en lugar de confiar en el id del header `Authorization`. Ver [El header `Authorization`](#el-header-authorization).
- RDS Proxy para el pooling de conexiones con muchos contenedores.
- Si `orders` crece mucho, mantener los saldos en una tabla (ledger) en lugar de agregarlos en cada request.
- Paginación en la búsqueda.
- Un contrato OpenAPI.
