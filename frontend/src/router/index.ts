import { createRouter, createWebHistory } from 'vue-router'

import HomeView from '../views/HomeView.vue'
import AutomationSettingsView from '../views/AutomationSettingsView.vue'
import CalendarView from '../views/CalendarView.vue'
import ConversationView from '../views/ConversationView.vue'
import NotificationView from '../views/NotificationView.vue'
import PipelineView from '../views/PipelineView.vue'
import PositionView from '../views/PositionView.vue'
import ProfileView from '../views/ProfileView.vue'
import StatsView from '../views/StatsView.vue'
import DeveloperConnectorView from '../views/DeveloperConnectorView.vue'

const developerRoutes = window.jobpilotDesktop?.developerMode
  ? [{ path: '/developer/connector', component: DeveloperConnectorView }]
  : []

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView },
    { path: '/profile', component: ProfileView },
    { path: '/positions/:id', component: PositionView, props: true },
    { path: '/automation/settings', component: AutomationSettingsView },
    { path: '/automation/pipeline', component: PipelineView },
    { path: '/automation/conversations', component: ConversationView },
    { path: '/automation/calendar', component: CalendarView },
    { path: '/automation/notifications', component: NotificationView },
    { path: '/automation/stats', component: StatsView },
    ...developerRoutes,
  ],
})
