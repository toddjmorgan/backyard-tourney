const express = require('express');
const authRoutes = require('./routes/auth');
const eventsRoutes = require('./routes/events');
const teamsRoutes = require('./routes/teams');
const startEventRoutes = require('./routes/startEvent');
const matchesRoutes = require('./routes/matches');
const bracketRoutes = require('./routes/bracket');

const app = express();
app.use(express.json());
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/events', eventsRoutes);
app.use('/api/v1/events/:id/teams', teamsRoutes);
app.use('/api/v1/events/:id/start', startEventRoutes);
app.use('/api/v1/events/:id/bracket', bracketRoutes);
app.use('/api/v1/matches', matchesRoutes);
app.use('/api/v1/admin/matches', matchesRoutes.adminRouter);

module.exports = { app };
