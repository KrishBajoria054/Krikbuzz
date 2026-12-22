import { app } from "./app.ts";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535");
}

app.listen(port, () => {
  console.log(`Krikbuzz API listening on port ${port}`);
});
