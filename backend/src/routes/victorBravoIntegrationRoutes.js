const express = require('express');
const {
    requireVictorBravoDirectIp,
    requireVictorBravoApiToken,
} = require('../middleware/victorBravoEntranteMiddleware');
const {
    updateVictorBravoTicketEstado,
    getVictorBravoTicket,
} = require('../controllers/victorBravoIntegrationController');

const router = express.Router();

router.use(requireVictorBravoDirectIp);
router.use(requireVictorBravoApiToken);

router.post('/tickets/:id/estado', updateVictorBravoTicketEstado);
router.get('/tickets/:id', getVictorBravoTicket);

module.exports = router;
