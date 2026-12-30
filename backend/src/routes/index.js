import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuctionRouter } from './auction.routes.js';
import { createAuthRouter } from '../auth/auth.routes.js';
import { createMeRouter } from '../auth/me.routes.js';
import { createContactRouter } from '../contact/contact.routes.js';
import { createAdminRouter } from '../admin/admin.routes.js';
import { createAdminAuthRouter } from '../adminAuth/adminAuth.routes.js';
import { createCatalogRouter, createPricingRouter } from '../catalog/catalog.routes.js';
import { payments } from '../payments/payments.routes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auctions', createAuctionRouter()); // public, read-only; GET /:id/full needs sign-in
router.use('/catalog', createCatalogRouter()); // public, read-only: hubs, categories, listing facets (counts from auctions)
router.use('/pricing', createPricingRouter({ checkoutReady: () => payments().checkoutState() })); // public, read-only: plans a SUPER_ADMIN published in the admin panel

// Auth: registration answers 503 REGISTRATION_UNAVAILABLE and sign-in 503 AUTH_UNAVAILABLE until every
// prerequisite in src/auth/prerequisites.js is met (approval, restricted DB user, migration, JWT secret).
// Registration is email-free; only password reset needs AWS SES. Nothing is written before that. GET /auth/status reports what is switched on.
router.use('/auth', createAuthRouter());
router.use('/me', createMeRouter()); // signed-in user's profile, sessions, saved auctions
// Razorpay subscription payments (signed in). 503 PAYMENTS_UNAVAILABLE until PAYMENTS_ENABLED and its prerequisites are
// in place. POST /payments/webhook is mounted in app.js, before the JSON parser. See docs/payments.md.
router.use('/payments', payments().router);
// Contact enquiries: validated, stores nothing; 503 CONTACT_UNAVAILABLE until a delivery channel is approved.
router.use('/contact', createContactRouter());
// Admin panel API: read-only; ADMIN role checked against the database on every request.
// 503 ADMIN_UNAVAILABLE until ADMIN_PANEL_APPROVED (and sign-in itself) is in place. See docs/admin-panel.md.
// Independent admin sign-in (auctionhub_admins, not users). Must stay BEFORE '/admin'. 503 ADMIN_AUTH_UNAVAILABLE
// until ADMIN_AUTH_APPROVED and its prerequisites are in place. See docs/admin-auth.md.
router.use('/admin/auth', createAdminAuthRouter());
router.use('/admin', createAdminRouter());

export default router;
