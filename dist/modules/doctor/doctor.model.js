export const DOCTOR_COLLECTION = "doctor_profiles";
export const doctorProfileIndexes = [
    {
        // One doctor profile per authenticated Better Auth user.
        key: { userId: 1 },
        unique: true,
        name: "uniq_doctor_profiles_userId",
    },
    {
        // Admin onboarding queue: review pending applications newest-first.
        key: { applicationStatus: 1, createdAt: -1 },
        name: "idx_doctor_profiles_applicationStatus_createdAt",
    },
    {
        // Public listing gate + common filters (approved/active/completed profiles by department/city).
        key: {
            applicationStatus: 1,
            accountStatus: 1,
            profileCompleted: 1,
            department: 1,
            city: 1,
        },
        name: "idx_doctor_profiles_public_listing_filters",
    },
    {
        // Supports uniqueness/conflict checks for BMDC/medical license numbers.
        key: { medicalLicenseNumber: 1 },
        unique: true,
        name: "uniq_doctor_profiles_medicalLicenseNumber",
    },
];
export const getDoctorProfileCollection = (db) => {
    return db.collection(DOCTOR_COLLECTION);
};
