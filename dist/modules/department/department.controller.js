import { listDepartments as getDepartments } from "./department.service.js";
const getDb = (req) => {
    const db = req.app.locals.db;
    if (!db) {
        throw new Error("Database connection is not available.");
    }
    return db;
};
export const listDepartments = async (req, res) => {
    try {
        const db = getDb(req);
        const departments = await getDepartments(db);
        res.status(200).json({
            success: true,
            message: "Departments retrieved successfully.",
            data: departments,
        });
    }
    catch (error) {
        console.error("List departments error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to retrieve departments.",
        });
    }
};
