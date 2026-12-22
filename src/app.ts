import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import apiRouter from "./routes/index.js";

const app: Express = express();

// The Next.js client runs on a different origin (port 3000), so browser
// requests must pass the CORS preflight before they reach the API.
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PATCH, DELETE, OPTIONS",
  );
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }

  next();
});

app.use(express.json());
// SSLCommerz redirect callbacks are posted as application/x-www-form-urlencoded.
app.use(express.urlencoded({ extended: false }));

app.get("/", (req: Request, res: Response) => {
  res.send("Hello DocSphere!");
});

// API routes
app.use("/api", apiRouter);

export default app;
