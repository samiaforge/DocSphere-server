import app from "./app.js";
import { connectToMongoDB } from "./config/db.js";
import { seedDepartments } from "./modules/department/department.seed.js";
const PORT = process.env.PORT || 5000;
async function startServer() {
    try {
        const client = await connectToMongoDB();
        const database = client.db("docspheredb");
        app.locals.db = database;
        await seedDepartments(database);
        app.listen(PORT, () => {
            console.log(`DocSphere server running on port ${PORT}`);
        });
    }
    catch (error) {
        console.error("Failed to start server:", error);
        process.exit(1);
    }
}
startServer();
