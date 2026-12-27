# DocSphere Server — Backend API

DocSphere Server is the RESTful backend API for DocSphere, a healthcare and doctor appointment management platform. It handles authentication verification, user management, doctor profiles, appointment scheduling, payments, prescriptions, reviews, and analytics.

## Live Deployment

- **Backend API:** https://doc-sphere-server.vercel.app
- **Frontend:** https://doc-sphere-client.vercel.app
- **Server Repository:** https://github.com/samiaforge/DocSphere-server
- **Client Repository:** https://github.com/samiaforge/DocSphere-client

## Technology Stack

- **Runtime:** Node.js
- **Framework:** Express.js 5
- **Language:** TypeScript
- **Database:** MongoDB Atlas
- **Authentication:** Better Auth JWT verification
- **Payment Gateway:** SSLCommerz
- **Image Hosting:** ImgBB
- **Deployment:** Vercel

## Core Features

### Authentication & Authorization
- JWT verification using Better Auth.
- Role-based authorization.
- Protected API endpoints.
- Patient, Doctor (Operator), and Admin access control.

### Doctor Management
- Doctor profile creation and management.
- Medical license and certificate information.
- Doctor verification and approval.
- Specialty and consultation fee management.
- Availability and schedule management.

### Appointment Management
- Appointment booking and conflict prevention.
- Slot availability validation.
- Patient and doctor appointment management.
- Dynamic appointment status calculation based on schedule and payment status.
- Appointment cancellation and meeting URL management.

### Payment Management
- SSLCommerz sandbox payment initialization.
- Payment success, failure, cancellation, and IPN handling.
- Transaction verification.
- Payment status management.
- Admin transaction records.

### Consultation & Prescriptions
- Patient consultation information.
- Attendance and consultation progress.
- Clinical diagnosis and consultation notes.
- Medicine and dosage information.
- Digital prescription creation and retrieval.
- Patient-specific prescription access.

### Reviews & Analytics
- Doctor review management.
- Featured reviews.
- Admin analytics.
- Doctor analytics.
- MongoDB aggregation pipelines.

## API Architecture

The backend follows a modular architecture.

```text
docsphere-server/
└── src/
    ├── modules/
    │   ├── appointments/
    │   ├── doctors/
    │   ├── payments/
    │   ├── prescriptions/
    │   ├── reviews/
    │   ├── users/
    │   └── analytics/
    ├── middleware/
    ├── routes/
    ├── config/
    ├── app.ts
    └── server.ts
```

Each module follows the project's established separation of concerns:

- Model
- Interface
- Validation
- Service
- Controller
- Routes

## Local Installation

### Prerequisites
- Node.js (LTS)
- npm
- MongoDB Atlas account
- SSLCommerz sandbox credentials

### 1. Clone the Repository

```bash
git clone [SERVER_REPOSITORY_URL]
cd docsphere-server
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the server project root.

```env
PORT=5000
NODE_ENV=development

# Database
MONGODB_URI=your_mongodb_connection_string

# Better Auth
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=your_better_auth_secret

# Frontend
FRONTEND_URL=http://localhost:3000

# SSLCommerz Sandbox
SSLCOMMERZ_STORE_ID=your_sandbox_store_id
SSLCOMMERZ_STORE_PASSWORD=your_sandbox_store_password
SSLCOMMERZ_STORE_IS_LIVE=false

# Image Upload
IMGBB_API_KEY=your_imgbb_api_key
```

> Add any other variables required by the actual server configuration. Production callback URLs and authentication settings must match the deployed frontend and backend.

### 4. Start the Development Server

```bash
npm run dev
```

The API server will run at:

http://localhost:5000

### 5. Type Checking and Production Build

```bash
npm run typecheck
npm run build
```

## Security

- JWT-based authentication.
- Role-based API authorization.
- Patient and doctor ownership verification.
- Server-side input validation.
- Secure payment callback verification.
- Protected database credentials.
- Environment-based secret management.
- CORS configuration for authorized frontend origins.

## Payment Configuration

DocSphere currently uses SSLCommerz sandbox mode.

```env
SSLCOMMERZ_STORE_IS_LIVE=false
```

The sandbox integration supports payment initialization, transaction verification, and payment callback handling.

**Note:** Sandbox transactions do not represent real payments.

## Database

The backend uses MongoDB Atlas with the `docspheredb` database.

Core collections include:

- `user`
- `doctor_profiles`
- `appointments`
- `payments`
- `prescriptions`
- `reviews`

## Deployment

The backend is deployed separately on Vercel.

**Production API:** https://doc-sphere-server.vercel.app

The frontend communicates with this API through the configured API base URL.

## Environment Security Guidelines

- Never commit `.env` files.
- Keep MongoDB credentials private.
- Never expose Better Auth secrets or payment credentials.
- Configure production environment variables in Vercel.
- Keep sandbox and production payment credentials separate.

## License

This project is developed as part of an academic web development assignment.
