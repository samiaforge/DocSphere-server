
import express, {
  type Express,
  type Request,
  type Response,
} from "express";

import apiRouter from "./routes/index.js";

const app: Express = express();

app.use(express.json());

app.get("/", (req: Request, res: Response) => {
  res.send("Hello DocSphere!");
});

// API routes
app.use("/api", apiRouter);

export default app;
