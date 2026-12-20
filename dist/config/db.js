import dns from "node:dns";
import { MongoClient } from "mongodb";
import "dotenv/config";
dns.setServers(["8.8.8.8", "8.8.4.4"]);
function getMongoUri() {
    const explicitUri = process.env.MONGODB_URI?.trim();
    if (explicitUri) {
        return explicitUri;
    }
    const user = process.env.DB_USER?.trim();
    const pass = process.env.DB_PASS?.trim();
    if (user && pass) {
        return `mongodb+srv://${user}:${pass}@cluster0.w23gcv8.mongodb.net/`;
    }
    throw new Error("MongoDB connection string is not configured.");
}
const client = new MongoClient(getMongoUri());
let connectionPromise = null;
export async function connectToMongoDB() {
    if (!connectionPromise) {
        connectionPromise = client.connect();
    }
    try {
        return await connectionPromise;
    }
    catch (error) {
        connectionPromise = null;
        throw error;
    }
}
export const db = client.db("docspheredb");
export async function disconnectFromMongoDB() {
    connectionPromise = null;
    await client.close();
}
