import express, {} from "express";
import apiRouter from "./routes/index.js";
const app = express();
app.use(express.json());
app.get("/", (req, res) => {
    res.send("Hello DocSphere!");
});
// API routes
app.use("/api", apiRouter);
export default app;
