import type { AdminLang } from '../adminI18n';

export interface CrmStrings {
  titleDashboard: string;
  subtitleDashboard: string;
  customizeWorkspace: string;
  resetLayout: string;
  savePreferences: string;
  chartType: string;
  chartBar: string;
  chartLine: string;
  chartArea: string;
  kpiTotalRegistered: string;
  kpiNewToday: string;
  kpiNewWeek: string;
  kpiNewMonth: string;
  kpiActive: string;
  kpiSuspended: string;
  kpiVerified: string;
  kpiUnverified: string;
  kpiCompletedDeposits: string;
  kpiCompletedWithdrawalsReal: string;
  kpiCompletedWithdrawalsSandbox: string;
  kpiPendingDeposits: string;
  kpiPendingWithdrawalsReal: string;
  kpiPendingWithdrawalsSandbox: string;
  kpiOpenTickets: string;
  kpiResolvedTickets: string;
  kpiPendingTasks: string;
  kpiPendingReviews: string;
  assistantTitle: string;
  assistantBadge: string;
  assistantPlaceholder: string;
  assistantAskBtn: string;
  assistantNotice: string;
  collapsePanel: string;
  expandPanel: string;
  customer360Title: string;
  selectCustomerPrompt: string;
  leftProfile: string;
  assignedStaff: string;
  unassigned: string;
  assignStaffBtn: string;
  tagsGroups: string;
  addTagPlaceholder: string;
  addTagBtn: string;
  tabOverview: string;
  tabFinance: string;
  tabActivity: string;
  tabSupport: string;
  tabNotes: string;
  tabVerification: string;
  tabCharts: string;
  addNotePlaceholder: string;
  addNoteBtn: string;
  alertsTitle: string;
  tasksTitle: string;
  newTaskTitle: string;
  createTaskBtn: string;
  overdueBadge: string;
  exportCsv: string;
  exportExcel: string;
  financeRestricted: string;
  readOnlyNotice: string;
  refresh: string;
  searchCustomers: string;
  viewProfile: string;
  noRecords: string;
  intOverview: string;
  intCrmDashboard: string;
  intCrmAnalytics: string;
  intAllPlayers: string;
  intNewCustomers: string;
  intCustomer360: string;
  intCustomerActivity: string;
  intCustomerGroups: string;
  intAdminAccounts: string;
  intStaffAssignments: string;
  intStandardView: string;
  intCrmFinancialReports: string;
  intAllTickets: string;
  intOpenTickets: string;
  intAssignedTickets: string;
  intResolvedTickets: string;
  intCustomerNotes: string;
  intStaffTasks: string;
  intSecuritySettings: string;
  intRiskCompliance: string;
  intOperationsReports: string;
  intAllSystemLogs: string;
  intCrmAuditLogs: string;
  intPlatformSettings: string;
  intCrmSettings: string;
}

const EN: CrmStrings = {
  titleDashboard: 'WinGo777 Enterprise CRM Dashboard',
  subtitleDashboard: 'Customer profiles, support workflows, compliance monitoring & separated financial reports',
  customizeWorkspace: 'Customize Workspace',
  resetLayout: 'Reset Default',
  savePreferences: 'Save Layout',
  chartType: 'Chart Type',
  chartBar: 'Bar',
  chartLine: 'Line',
  chartArea: 'Area',
  kpiTotalRegistered: 'Total Customers',
  kpiNewToday: 'New Today',
  kpiNewWeek: 'New This Week',
  kpiNewMonth: 'New This Month',
  kpiActive: 'Active Accounts',
  kpiSuspended: 'Suspended Accounts',
  kpiVerified: 'Verified Accounts',
  kpiUnverified: 'Unverified Accounts',
  kpiCompletedDeposits: 'Completed Deposits',
  kpiCompletedWithdrawalsReal: 'Completed Withdrawals (Real)',
  kpiCompletedWithdrawalsSandbox: 'Completed Withdrawals (Sandbox)',
  kpiPendingDeposits: 'Pending Deposits',
  kpiPendingWithdrawalsReal: 'Pending Withdrawals (Real)',
  kpiPendingWithdrawalsSandbox: 'Pending Withdrawals (Sandbox)',
  kpiOpenTickets: 'Open Tickets',
  kpiResolvedTickets: 'Resolved Tickets',
  kpiPendingTasks: 'Pending Tasks',
  kpiPendingReviews: 'Pending Reviews',
  assistantTitle: 'CRM Assistant',
  assistantBadge: 'Rule-Based SQL Engine (Read-Only)',
  assistantPlaceholder: 'Ask about tickets, withdrawals, verification, tasks...',
  assistantAskBtn: 'Run Query',
  assistantNotice: 'Rule-based authoritative database queries only. Never alters balances or executes payouts.',
  collapsePanel: 'Collapse Assistant',
  expandPanel: 'Open CRM Assistant',
  customer360Title: 'Customer 360° Profile',
  selectCustomerPrompt: 'Select any customer from All Customers or click View Profile to open Customer 360°.',
  leftProfile: 'Customer Profile',
  assignedStaff: 'Assigned Staff',
  unassigned: 'Unassigned',
  assignStaffBtn: 'Assign',
  tagsGroups: 'Groups & Tags',
  addTagPlaceholder: 'Add custom tag...',
  addTagBtn: 'Add Tag',
  tabOverview: 'Overview',
  tabFinance: 'Financial History',
  tabActivity: 'Activity Timeline',
  tabSupport: 'Support History',
  tabNotes: 'Internal Notes',
  tabVerification: 'Verification',
  tabCharts: 'Charts',
  addNotePlaceholder: 'Record internal customer service note (never include passwords or keys)...',
  addNoteBtn: 'Save Note',
  alertsTitle: 'Protection & Compliance Alerts',
  tasksTitle: 'Follow-up Tasks',
  newTaskTitle: 'New Follow-up Task',
  createTaskBtn: 'Create Task',
  overdueBadge: 'OVERDUE',
  exportCsv: 'Export CSV',
  exportExcel: 'Export Excel',
  financeRestricted: 'Financial details are restricted to Super Admin and Finance roles.',
  readOnlyNotice: 'Read-Only Staff mode: modifications are disabled.',
  refresh: 'Refresh',
  searchCustomers: 'Search customer ID, username, or email...',
  viewProfile: 'View Profile',
  noRecords: 'No records found.',
  intOverview: 'Overview',
  intCrmDashboard: 'CRM Dashboard',
  intCrmAnalytics: 'CRM Analytics',
  intAllPlayers: 'All Customers',
  intNewCustomers: 'New Customers',
  intCustomer360: 'Customer 360°',
  intCustomerActivity: 'Customer Activity',
  intCustomerGroups: 'Customer Groups',
  intAdminAccounts: 'Administrator Accounts',
  intStaffAssignments: 'Staff Assignment & Tasks',
  intStandardView: 'Standard Operations',
  intCrmFinancialReports: 'CRM Financial Reports',
  intAllTickets: 'All Tickets',
  intOpenTickets: 'Open Tickets',
  intAssignedTickets: 'Assigned Tickets',
  intResolvedTickets: 'Resolved Tickets',
  intCustomerNotes: 'Customer Notes',
  intStaffTasks: 'Staff Tasks',
  intSecuritySettings: 'Security Settings',
  intRiskCompliance: 'Risk & Compliance',
  intOperationsReports: 'Operations & Category Reports',
  intAllSystemLogs: 'All System Logs',
  intCrmAuditLogs: 'CRM Audit Logs',
  intPlatformSettings: 'Platform Settings',
  intCrmSettings: 'CRM Settings',
};

const ZH: CrmStrings = {
  titleDashboard: 'WinGo777 企业级 CRM 仪表板',
  subtitleDashboard: '客户档案、客服工单流程、合规审查及沙盒/真实财务分离报表',
  customizeWorkspace: '自定义工作区',
  resetLayout: '恢复默认',
  savePreferences: '保存布局',
  chartType: '图表类型',
  chartBar: '柱状图',
  chartLine: '折线图',
  chartArea: '面积图',
  kpiTotalRegistered: '注册客户总数',
  kpiNewToday: '今日新增',
  kpiNewWeek: '本周新增',
  kpiNewMonth: '本月新增',
  kpiActive: '活跃账户',
  kpiSuspended: '已停用账户',
  kpiVerified: '已验证账户',
  kpiUnverified: '未验证账户',
  kpiCompletedDeposits: '已完成充值',
  kpiCompletedWithdrawalsReal: '已完成提现（真实）',
  kpiCompletedWithdrawalsSandbox: '已完成提现（沙盒）',
  kpiPendingDeposits: '待处理充值',
  kpiPendingWithdrawalsReal: '待处理提现（真实）',
  kpiPendingWithdrawalsSandbox: '待处理提现（沙盒）',
  kpiOpenTickets: '未解决工单',
  kpiResolvedTickets: '已解决工单',
  kpiPendingTasks: '待办任务',
  kpiPendingReviews: '待审核账户',
  assistantTitle: 'CRM 智能助手',
  assistantBadge: '基于规则的数据库查询引擎（只读）',
  assistantPlaceholder: '查询工单、提现、账户验证、逾期任务...',
  assistantAskBtn: '执行查询',
  assistantNotice: '仅执行权威数据库只读查询，绝不修改余额或执行打款。',
  collapsePanel: '收起助手面板',
  expandPanel: '展开 CRM 助手',
  customer360Title: '客户 360° 档案',
  selectCustomerPrompt: '请在“全部客户”中选择客户或点击“查看档案”进入客户 360° 视图。',
  leftProfile: '客户资料',
  assignedStaff: '负责客服',
  unassigned: '未分配',
  assignStaffBtn: '分配',
  tagsGroups: '客户分组与标签',
  addTagPlaceholder: '添加自定义标签...',
  addTagBtn: '添加标签',
  tabOverview: '概览',
  tabFinance: '财务历史',
  tabActivity: '活动时间线',
  tabSupport: '客服历史',
  tabNotes: '内部备注',
  tabVerification: '账户验证',
  tabCharts: '交易图表',
  addNotePlaceholder: '记录内部客服备注（切勿填写密码或密钥）...',
  addNoteBtn: '保存备注',
  alertsTitle: '账户保护与合规提醒',
  tasksTitle: '跟进任务',
  newTaskTitle: '新建跟进任务',
  createTaskBtn: '创建任务',
  overdueBadge: '已逾期',
  exportCsv: '导出 CSV',
  exportExcel: '导出 Excel',
  financeRestricted: '财务明细仅限超级管理员及财务人员查看。',
  readOnlyNotice: '只读权限模式：已禁用修改操作。',
  refresh: '刷新',
  searchCustomers: '搜索客户 ID、用户名或邮箱...',
  viewProfile: '查看档案',
  noRecords: '暂无记录。',
  intOverview: '总览',
  intCrmDashboard: 'CRM 仪表板',
  intCrmAnalytics: 'CRM 分析',
  intAllPlayers: '全部客户',
  intNewCustomers: '新注册客户',
  intCustomer360: '客户 360°',
  intCustomerActivity: '客户活动',
  intCustomerGroups: '客户分组',
  intAdminAccounts: '管理员账户',
  intStaffAssignments: '客服分配与任务',
  intStandardView: '标准业务管理',
  intCrmFinancialReports: 'CRM 财务报表',
  intAllTickets: '全部工单',
  intOpenTickets: '待处理工单',
  intAssignedTickets: '已分配工单',
  intResolvedTickets: '已解决工单',
  intCustomerNotes: '客户备注',
  intStaffTasks: '客服任务',
  intSecuritySettings: '安全设置',
  intRiskCompliance: '风险与合规',
  intOperationsReports: '运营与分类报表',
  intAllSystemLogs: '全部系统日志',
  intCrmAuditLogs: 'CRM 审计日志',
  intPlatformSettings: '平台设置',
  intCrmSettings: 'CRM 设置',
};

const KM: CrmStrings = {
  titleDashboard: 'ផ្ទាំងគ្រប់គ្រង CRM កម្រិតសហគ្រាស WinGo777',
  subtitleDashboard: 'ប្រវត្តិរូបអតិថិជន ការងារជំនួយ ការត្រួតពិនិត្យអនុលោមភាព និងរបាយការណ៍ហិរញ្ញវត្ថុ',
  customizeWorkspace: 'កំណត់ផ្ទៃការងារផ្ទាល់ខ្លួន',
  resetLayout: 'កំណត់ឡើងវិញ',
  savePreferences: 'រក្សាទុកប្លង់',
  chartType: 'ប្រភេទក្រាហ្វិក',
  chartBar: 'របារ',
  chartLine: 'បន្ទាត់',
  chartArea: 'ផ្ទៃ',
  kpiTotalRegistered: 'អតិថិជនសរុប',
  kpiNewToday: 'ថ្មីថ្ងៃនេះ',
  kpiNewWeek: 'ថ្មីសប្តាហ៍នេះ',
  kpiNewMonth: 'ថ្មីខែនេះ',
  kpiActive: 'គណនីសកម្ម',
  kpiSuspended: 'គណនីត្រូវបានផ្អាក',
  kpiVerified: 'គណនីបានផ្ទៀងផ្ទាត់',
  kpiUnverified: 'គណនីមិនទាន់ផ្ទៀងផ្ទាត់',
  kpiCompletedDeposits: 'ការដាក់ប្រាក់បានបញ្ចប់',
  kpiCompletedWithdrawalsReal: 'ការដកប្រាក់បានបញ្ចប់ (ប្រាក់ពិត)',
  kpiCompletedWithdrawalsSandbox: 'ការដកប្រាក់បានបញ្ចប់ (សាកល្បង)',
  kpiPendingDeposits: 'ការដាក់ប្រាក់កំពុងរង់ចាំ',
  kpiPendingWithdrawalsReal: 'ការដកប្រាក់កំពុងរង់ចាំ (ប្រាក់ពិត)',
  kpiPendingWithdrawalsSandbox: 'ការដកប្រាក់កំពុងរង់ចាំ (សាកល្បង)',
  kpiOpenTickets: 'សំបុត្រកំពុងបើក',
  kpiResolvedTickets: 'សំបុត្របានដោះស្រាយ',
  kpiPendingTasks: 'កិច្ចការកំពុងរង់ចាំ',
  kpiPendingReviews: 'គណនីរង់ចាំពិនិត្យ',
  assistantTitle: 'ជំនួយការ CRM',
  assistantBadge: 'ម៉ាស៊ីនសំណួរទិន្នន័យផ្អែកលើច្បាប់ (អានប៉ុណ្ណោះ)',
  assistantPlaceholder: 'សួរអំពីសំបុត្រ ការដកប្រាក់ ការផ្ទៀងផ្ទាត់ កិច្ចការ...',
  assistantAskBtn: 'ដំណើរការ',
  assistantNotice: 'សំណួរទិន្នន័យអានប៉ុណ្ណោះ។ មិនកែប្រែសមតុល្យ ឬអនុម័តការទូទាត់ទេ។',
  collapsePanel: 'បង្រួមជំនួយការ',
  expandPanel: 'បើកជំនួយការ CRM',
  customer360Title: 'ប្រវត្តិរូបអតិថិជន 360°',
  selectCustomerPrompt: 'ជ្រើសរើសអតិថិជនពីតារាង ឬចុច មើលប្រវត្តិរូប ដើម្បីបើក Customer 360°។',
  leftProfile: 'ប្រវត្តិរូបអតិថិជន',
  assignedStaff: 'បុគ្គលិកទទួលបន្ទុក',
  unassigned: 'មិនទាន់ចាត់តាំង',
  assignStaffBtn: 'ចាត់តាំង',
  tagsGroups: 'ក្រុម និងស្លាក',
  addTagPlaceholder: 'បន្ថែមស្លាកផ្ទាល់ខ្លួន...',
  addTagBtn: 'បន្ថែមស្លាក',
  tabOverview: 'ទិដ្ឋភាពទូទៅ',
  tabFinance: 'ប្រវត្តិហិរញ្ញវត្ថុ',
  tabActivity: 'សកម្មភាពតាមលំដាប់ពេល',
  tabSupport: 'ប្រវត្តិជំនួយ',
  tabNotes: 'កំណត់ត្រាផ្ទៃក្នុង',
  tabVerification: 'ការផ្ទៀងផ្ទាត់',
  tabCharts: 'ក្រាហ្វិក',
  addNotePlaceholder: 'កត់ត្រាកំណត់ចំណាំផ្ទៃក្នុង (កុំបញ្ចូលពាក្យសម្ងាត់)...',
  addNoteBtn: 'រក្សាទុកកំណត់ត្រា',
  alertsTitle: 'ការជូនដំណឹងការពារគណនី និងអនុលោមភាព',
  tasksTitle: 'កិច្ចការតាមដាន',
  newTaskTitle: 'បង្កើតកិច្ចការតាមដានថ្មី',
  createTaskBtn: 'បង្កើតកិច្ចការ',
  overdueBadge: 'ហួសកំណត់',
  exportCsv: 'នាំចេញ CSV',
  exportExcel: 'នាំចេញ Excel',
  financeRestricted: 'ព័ត៌មានហិរញ្ញវត្ថុសម្រាប់តែ Super Admin និង Finance ប៉ុណ្ណោះ។',
  readOnlyNotice: 'របៀបអានប៉ុណ្ណោះ៖ ការកែប្រែត្រូវបានបិទ។',
  refresh: 'ផ្ទុកឡើងវិញ',
  searchCustomers: 'ស្វែងរក ID អតិថិជន ឈ្មោះ ឬអ៊ីមែល...',
  viewProfile: 'មើលប្រវត្តិរូប',
  noRecords: 'មិនមានទិន្នន័យទេ។',
  intOverview: 'ទិដ្ឋភាពទូទៅ',
  intCrmDashboard: 'ផ្ទាំងគ្រប់គ្រង CRM',
  intCrmAnalytics: 'ការវិភាគ CRM',
  intAllPlayers: 'អតិថិជនទាំងអស់',
  intNewCustomers: 'អតិថិជនថ្មី',
  intCustomer360: 'អតិថិជន 360°',
  intCustomerActivity: 'សកម្មភាពអតិថិជន',
  intCustomerGroups: 'ក្រុមអតិថិជន',
  intAdminAccounts: 'គណនីអ្នកគ្រប់គ្រង',
  intStaffAssignments: 'ការចាត់តាំងបុគ្គលិក និងកិច្ចការ',
  intStandardView: 'ប្រតិបត្តិការស្តង់ដារ',
  intCrmFinancialReports: 'របាយការណ៍ហិរញ្ញវត្ថុ CRM',
  intAllTickets: 'សំបុត្រទាំងអស់',
  intOpenTickets: 'សំបុត្រកំពុងបើក',
  intAssignedTickets: 'សំបុត្របានចាត់តាំង',
  intResolvedTickets: 'សំបុត្របានដោះស្រាយ',
  intCustomerNotes: 'កំណត់ត្រាអតិថិជន',
  intStaffTasks: 'កិច្ចការបុគ្គលិក',
  intSecuritySettings: 'ការកំណត់សុវត្ថិភាព',
  intRiskCompliance: 'ហានិភ័យ និងអនុលោមភាព',
  intOperationsReports: 'របាយការណ៍ប្រតិបត្តិការ និងប្រភេទ',
  intAllSystemLogs: 'កំណត់ហេតុប្រព័ន្ធទាំងអស់',
  intCrmAuditLogs: 'កំណត់ហេតុសវនកម្ម CRM',
  intPlatformSettings: 'ការកំណត់វេទិកា',
  intCrmSettings: 'ការកំណត់ CRM',
};

const MAP: Record<AdminLang, CrmStrings> = { en: EN, 'zh-CN': ZH, km: KM };

export function crmT(lang: AdminLang): CrmStrings {
  return MAP[lang] || EN;
}
