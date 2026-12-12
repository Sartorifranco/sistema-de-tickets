const express = require('express');
const router = express.Router();
const { getPublicCompanies, getPublicDepartments } = require('../controllers/publicDataController');

// Rutas públicas - SIN token (registro)
router.get('/companies', getPublicCompanies);
router.get('/departments', getPublicDepartments);

module.exports = router;