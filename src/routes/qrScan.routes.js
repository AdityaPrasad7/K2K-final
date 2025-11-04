import { Router } from 'express';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { scanGlobalQR } from '../controllers/qrScanController.js';

const router = Router();
router.use(verifyJWT);

router.route('/qr/scan').get(scanGlobalQR);

export default router;
