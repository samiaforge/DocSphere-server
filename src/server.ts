
import app from "./app.js";
import { connectToMongoDB } from "./config/db.js";

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    const client = await connectToMongoDB();

    app.locals.db = client.db("docspheredb");

    app.listen(PORT, () => {
      console.log(`DocSphere server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error);
    process.exit(1);
  }
}

startServer();
