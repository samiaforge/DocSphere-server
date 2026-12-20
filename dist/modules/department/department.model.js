export const DEPARTMENT_COLLECTION = "departments";
export const departmentIndexes = [
    {
        key: { slug: 1 },
        unique: true,
        name: "uniq_departments_slug",
    },
    {
        key: { isActive: 1, sortOrder: 1 },
        name: "idx_departments_active_sortOrder",
    },
];
export const getDepartmentCollection = (db) => {
    return db.collection(DEPARTMENT_COLLECTION);
};
