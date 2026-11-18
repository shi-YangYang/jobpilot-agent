import { createRouter, createWebHistory } from 'vue-router'

import ChatView from '../views/ChatView.vue'
import HomeView from '../views/HomeView.vue'
import ModelSettingsView from '../views/ModelSettingsView.vue'
import MessageTemplatesView from '../views/MessageTemplatesView.vue'
import GeneralSettingsView from '../views/GeneralSettingsView.vue'
import AutomationSettingsView from '../views/AutomationSettingsView.vue'
import CalendarView from '../views/CalendarView.vue'
import ConversationView from '../views/ConversationView.vue'

import PositionView from '../views/PositionView.vue'
import ProfileView from '../views/ProfileView.vue'

import DeveloperConnectorView from '../views/DeveloperConnectorView.vue'

const developerRoutes = window.jobpilotDesktop?.developerMode
  ? [{ path: '/developer/connector', component: DeveloperConnectorView }]
  : []

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/chat', component: ChatView },
    { path: '/', component: HomeView },
    { path: '/profile', component: ProfileView },
    { path: '/positions/:id', component: PositionView, props: true },
    { path: '/automation/settings', redirect: '/settings/assistant' },
    { path: '/settings', redirect: '/settings/models' },
    { path: '/settings/models', component: ModelSettingsView },
    { path: '/settings/assistant', component: AutomationSettingsView },
    { path: '/settings/templates', component: MessageTemplatesView },
    { path: '/settings/general', component: GeneralSettingsView },
    {
      path: '/automation/pipeline',
      redirect: (to) => ({
        path:
          typeof to.query.position_id === 'string'
            ? `/positions/${encodeURIComponent(to.query.position_id)}`
            : '/',
        query: { ...to.query, tab: 'applications' },
      }),
    },
    { path: '/automation/conversations', component: ConversationView },
    { path: '/automation/calendar', component: CalendarView },
    {
      path: '/automation/notifications',
      redirect: (to) => ({
        path: '/automation/conversations',
        query: { ...to.query, tab: 'notifications' },
      }),
    },
    {
      path: '/automation/approvals',
      redirect: (to) => ({
        path: '/automation/conversations',
        query: { ...to.query, tab: 'approvals' },
      }),
    },
    {
      path: '/automation/stats',
      redirect: (to) => ({ path: '/', query: { ...to.query, tab: 'stats' } }),
    },
    ...developerRoutes,
  ],
})
