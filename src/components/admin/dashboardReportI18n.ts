import type { AdminLang } from './adminI18n';

export interface DashboardReportStrings {
  sectionTitle: string;
  sectionSubtitle: string;
  refresh: string;
  lastUpdated: string;
  loadError: string;
  reportingPeriod: string;
  timezoneLabel: string;
  scopeAll: string;
  scopeSandbox: string;
  scopeReal: string;
  sandboxChartBadge: string;
  presetToday: string;
  presetYesterday: string;
  preset7d: string;
  preset30d: string;
  presetThisMonth: string;
  presetLastMonth: string;
  presetAll: string;
  presetCustom: string;
  startDate: string;
  endDate: string;
  kpiTotalCustomers: string;
  kpiActivePlayers: string;
  kpiCompletedDeposits: string;
  kpiCompletedWithdrawals: string;
  kpiPendingDeposits: string;
  kpiPendingWithdrawals: string;
  kpiDepositCount: string;
  kpiWithdrawalCount: string;
  kpiNetCashFlow: string;
  netCashFlowNote: string;
  sandboxBreakdown: string;
  realBreakdown: string;
  chartsTitle: string;
  granularityDaily: string;
  granularityWeekly: string;
  granularityMonthly: string;
  chartVolumeTitle: string;
  chartCountTitle: string;
  depositsLabel: string;
  withdrawalsLabel: string;
  netCashFlowLabel: string;
  customerSummaryTitle: string;
  searchCustomerPlaceholder: string;
  exportCsv: string;
  exportExcel: string;
  colPlayerId: string;
  colUsername: string;
  colTotalDeposits: string;
  colTotalWithdrawals: string;
  colPendingDeposits: string;
  colPendingWithdrawals: string;
  colDepositCount: string;
  colWithdrawalCount: string;
  colAvailableBalance: string;
  colNetCashFlow: string;
  colLastTxDate: string;
  colActions: string;
  viewDetails: string;
  noRecords: string;
  showingPage: string;
  prevPage: string;
  nextPage: string;
  customerModalTitle: string;
  depositHistoryTitle: string;
  withdrawalHistoryTitle: string;
  closeBtn: string;
  depositReportTitle: string;
  withdrawalReportTitle: string;
  colDepositRef: string;
  colPaymentMethod: string;
  colAmount: string;
  colCurrency: string;
  colTxRef: string;
  colRequestDate: string;
  colCompletionDate: string;
  colStatus: string;
  colWithdrawalRef: string;
  colMethod: string;
  colRequestedAmount: string;
  colFees: string;
  colNetAmount: string;
  colMaskedDest: string;
  filterAll: string;
  filterPending: string;
  filterApproved: string;
  filterProcessing: string;
  filterCompleted: string;
  filterRejected: string;
  filterFailed: string;
  methodUsdt: string;
  methodBank: string;
}

const EN: DashboardReportStrings = {
  sectionTitle: 'Financial Report Management',
  sectionSubtitle: 'Authoritative customer deposit, withdrawal, and cash flow analytics',
  refresh: 'Refresh',
  lastUpdated: 'Last Updated',
  loadError: 'Failed to load authoritative financial report data. Retrying or click Refresh.',
  reportingPeriod: 'Reporting Period',
  timezoneLabel: 'Timezone',
  scopeAll: 'All (Separated)',
  scopeSandbox: 'Sandbox Only',
  scopeReal: 'Real-Money Only',
  sandboxChartBadge: 'Sandbox Records Included',
  presetToday: 'Today',
  presetYesterday: 'Yesterday',
  preset7d: 'Last 7 Days',
  preset30d: 'Last 30 Days',
  presetThisMonth: 'This Month',
  presetLastMonth: 'Last Month',
  presetAll: 'All Time',
  presetCustom: 'Custom',
  startDate: 'Start Date',
  endDate: 'End Date',
  kpiTotalCustomers: 'Total Customers',
  kpiActivePlayers: 'Active Players',
  kpiCompletedDeposits: 'Completed Deposits',
  kpiCompletedWithdrawals: 'Completed Withdrawals',
  kpiPendingDeposits: 'Pending Deposit Amount',
  kpiPendingWithdrawals: 'Pending Withdrawal Amount',
  kpiDepositCount: 'Deposit Transactions',
  kpiWithdrawalCount: 'Withdrawal Transactions',
  kpiNetCashFlow: 'Net Cash Flow',
  netCashFlowNote: 'Completed Deposits minus Completed Withdrawals (Cash Flow)',
  sandboxBreakdown: 'Sandbox',
  realBreakdown: 'Real',
  chartsTitle: 'Deposit & Withdrawal Trends',
  granularityDaily: 'Daily',
  granularityWeekly: 'Weekly',
  granularityMonthly: 'Monthly',
  chartVolumeTitle: 'Completed Deposits vs Completed Withdrawals & Net Cash Flow',
  chartCountTitle: 'Deposit & Withdrawal Transaction Counts',
  depositsLabel: 'Completed Deposits',
  withdrawalsLabel: 'Completed Withdrawals',
  netCashFlowLabel: 'Net Cash Flow',
  customerSummaryTitle: 'Customer Financial Summary',
  searchCustomerPlaceholder: 'Search username or Player ID...',
  exportCsv: 'Export CSV',
  exportExcel: 'Export Excel',
  colPlayerId: 'Player ID',
  colUsername: 'Username',
  colTotalDeposits: 'Total Deposits',
  colTotalWithdrawals: 'Total Withdrawals',
  colPendingDeposits: 'Pending Deposits',
  colPendingWithdrawals: 'Pending Withdrawals',
  colDepositCount: 'Deposit Count',
  colWithdrawalCount: 'Withdrawal Count',
  colAvailableBalance: 'Available Balance',
  colNetCashFlow: 'Net Cash Flow',
  colLastTxDate: 'Last Transaction Date',
  colActions: 'Actions',
  viewDetails: 'View Details',
  noRecords: 'No matching financial records found for the selected filter.',
  showingPage: 'Page',
  prevPage: 'Previous',
  nextPage: 'Next',
  customerModalTitle: 'Customer Financial Details',
  depositHistoryTitle: 'Complete Deposit History',
  withdrawalHistoryTitle: 'Complete Withdrawal History',
  closeBtn: 'Close',
  depositReportTitle: 'Deposit Report',
  withdrawalReportTitle: 'Withdrawal Report',
  colDepositRef: 'Deposit Ref',
  colPaymentMethod: 'Payment Method',
  colAmount: 'Amount',
  colCurrency: 'Currency',
  colTxRef: 'Transaction Ref',
  colRequestDate: 'Request Date & Time',
  colCompletionDate: 'Completion Date & Time',
  colStatus: 'Status',
  colWithdrawalRef: 'Withdrawal Ref',
  colMethod: 'Withdrawal Method',
  colRequestedAmount: 'Requested',
  colFees: 'Fees',
  colNetAmount: 'Net Amount',
  colMaskedDest: 'Masked Destination',
  filterAll: 'All',
  filterPending: 'Pending',
  filterApproved: 'Approved',
  filterProcessing: 'Processing',
  filterCompleted: 'Completed',
  filterRejected: 'Rejected',
  filterFailed: 'Failed',
  methodUsdt: 'USDT (TRC20)',
  methodBank: 'Bank Transfer',
};

const ZH: DashboardReportStrings = {
  sectionTitle: '财务报表管理',
  sectionSubtitle: '权威客户充值、提现与净现金流数据分析',
  refresh: '刷新',
  lastUpdated: '最后更新',
  loadError: '无法加载权威财务报表数据，请重试或点击刷新。',
  reportingPeriod: '统计周期',
  timezoneLabel: '时区',
  scopeAll: '全部（已区分）',
  scopeSandbox: '仅沙盒',
  scopeReal: '仅真钱',
  sandboxChartBadge: '包含沙盒测试记录',
  presetToday: '今天',
  presetYesterday: '昨天',
  preset7d: '最近7天',
  preset30d: '最近30天',
  presetThisMonth: '本月',
  presetLastMonth: '上月',
  presetAll: '全部时间',
  presetCustom: '自定义',
  startDate: '开始日期',
  endDate: '结束日期',
  kpiTotalCustomers: '客户总数',
  kpiActivePlayers: '活跃玩家',
  kpiCompletedDeposits: '已完成充值总额',
  kpiCompletedWithdrawals: '已完成提现总额',
  kpiPendingDeposits: '待处理充值金额',
  kpiPendingWithdrawals: '待处理提现金额',
  kpiDepositCount: '充值笔数',
  kpiWithdrawalCount: '提现笔数',
  kpiNetCashFlow: '净现金流',
  netCashFlowNote: '已完成充值减去已完成提现（现金流，非利润）',
  sandboxBreakdown: '沙盒',
  realBreakdown: '真实',
  chartsTitle: '充值与提现趋势图表',
  granularityDaily: '按日',
  granularityWeekly: '按周',
  granularityMonthly: '按月',
  chartVolumeTitle: '已完成充值 vs 已完成提现及净现金流',
  chartCountTitle: '充值与提现交易笔数',
  depositsLabel: '已完成充值',
  withdrawalsLabel: '已完成提现',
  netCashFlowLabel: '净现金流',
  customerSummaryTitle: '客户财务汇总',
  searchCustomerPlaceholder: '搜索用户名或玩家 ID...',
  exportCsv: '导出 CSV',
  exportExcel: '导出 Excel',
  colPlayerId: '玩家 ID',
  colUsername: '用户名',
  colTotalDeposits: '总充值',
  colTotalWithdrawals: '总提现',
  colPendingDeposits: '待处理充值',
  colPendingWithdrawals: '待处理提现',
  colDepositCount: '充值次数',
  colWithdrawalCount: '提现次数',
  colAvailableBalance: '可用余额',
  colNetCashFlow: '净现金流',
  colLastTxDate: '最近交易时间',
  colActions: '操作',
  viewDetails: '查看详情',
  noRecords: '所选筛选条件下无财务记录。',
  showingPage: '第',
  prevPage: '上一页',
  nextPage: '下一页',
  customerModalTitle: '客户财务详情',
  depositHistoryTitle: '完整充值记录',
  withdrawalHistoryTitle: '完整提现记录',
  closeBtn: '关闭',
  depositReportTitle: '充值报表',
  withdrawalReportTitle: '提现报表',
  colDepositRef: '充值单号',
  colPaymentMethod: '支付方式',
  colAmount: '金额',
  colCurrency: '币种',
  colTxRef: '交易参考号',
  colRequestDate: '申请时间',
  colCompletionDate: '完成时间',
  colStatus: '状态',
  colWithdrawalRef: '提现单号',
  colMethod: '提现方式',
  colRequestedAmount: '申请金额',
  colFees: '手续费',
  colNetAmount: '净到账金额',
  colMaskedDest: '脱敏收款地址',
  filterAll: '全部',
  filterPending: '待处理',
  filterApproved: '已批准',
  filterProcessing: '处理中',
  filterCompleted: '已完成',
  filterRejected: '已拒绝',
  filterFailed: '失败',
  methodUsdt: 'USDT (TRC20)',
  methodBank: '银行转账',
};

const KM: DashboardReportStrings = {
  sectionTitle: 'ការគ្រប់គ្រងរបាយការណ៍ហិរញ្ញវត្ថុ',
  sectionSubtitle: 'ទិន្នន័យដាក់ប្រាក់ ដកប្រាក់ និងលំហូរសាច់ប្រាក់សុទ្ធរបស់អតិថិជន',
  refresh: 'ផ្ទុកឡើងវិញ',
  lastUpdated: 'បានធ្វើបច្ចុប្បន្នភាពចុងក្រោយ',
  loadError: 'មិនអាចផ្ទុកទិន្នន័យរបាយការណ៍ហិរញ្ញវត្ថុបានទេ។ សូមចុចផ្ទុកឡើងវិញ។',
  reportingPeriod: 'រយៈពេលរបាយការណ៍',
  timezoneLabel: 'តំបន់ពេលវេលា',
  scopeAll: 'ទាំងអស់ (បំបែកគ្នា)',
  scopeSandbox: 'សាកល្បងប៉ុណ្ណោះ',
  scopeReal: 'ប្រាក់ពិតប៉ុណ្ណោះ',
  sandboxChartBadge: 'រួមបញ្ចូលទិន្នន័យសាកល្បង',
  presetToday: 'ថ្ងៃនេះ',
  presetYesterday: 'ម្សិលមិញ',
  preset7d: '៧ ថ្ងៃចុងក្រោយ',
  preset30d: '៣០ ថ្ងៃចុងក្រោយ',
  presetThisMonth: 'ខែនេះ',
  presetLastMonth: 'ខែមុន',
  presetAll: 'ពេលវេលាទាំងអស់',
  presetCustom: 'កំណត់ផ្ទាល់ខ្លួន',
  startDate: 'ថ្ងៃចាប់ផ្តើម',
  endDate: 'ថ្ងៃបញ្ចប់',
  kpiTotalCustomers: 'អតិថិជនសរុប',
  kpiActivePlayers: 'អ្នកលេងសកម្ម',
  kpiCompletedDeposits: 'ការដាក់ប្រាក់បានបញ្ចប់សរុប',
  kpiCompletedWithdrawals: 'ការដកប្រាក់បានបញ្ចប់សរុប',
  kpiPendingDeposits: 'ចំនួនដាក់ប្រាក់កំពុងរង់ចាំ',
  kpiPendingWithdrawals: 'ចំនួនដកប្រាក់កំពុងរង់ចាំ',
  kpiDepositCount: 'ចំនួនប្រតិបត្តិការដាក់ប្រាក់',
  kpiWithdrawalCount: 'ចំនួនប្រតិបត្តិការដកប្រាក់',
  kpiNetCashFlow: 'លំហូរសាច់ប្រាក់សុទ្ធ',
  netCashFlowNote: 'ដាក់ប្រាក់បានបញ្ចប់ ដក ដកប្រាក់បានបញ្ចប់ (លំហូរសាច់ប្រាក់)',
  sandboxBreakdown: 'សាកល្បង',
  realBreakdown: 'ប្រាក់ពិត',
  chartsTitle: 'ក្រាហ្វិកនិន្នាការដាក់ និងដកប្រាក់',
  granularityDaily: 'ប្រចាំថ្ងៃ',
  granularityWeekly: 'ប្រចាំសប្តាហ៍',
  granularityMonthly: 'ប្រចាំខែ',
  chartVolumeTitle: 'ដាក់ប្រាក់បានបញ្ចប់ vs ដកប្រាក់បានបញ្ចប់ និងលំហូរសុទ្ធ',
  chartCountTitle: 'ចំនួនប្រតិបត្តិការដាក់ និងដកប្រាក់',
  depositsLabel: 'ដាក់ប្រាក់បានបញ្ចប់',
  withdrawalsLabel: 'ដកប្រាក់បានបញ្ចប់',
  netCashFlowLabel: 'លំហូរសាច់ប្រាក់សុទ្ធ',
  customerSummaryTitle: 'សង្ខេបហិរញ្ញវត្ថុអតិថិជន',
  searchCustomerPlaceholder: 'ស្វែងរកឈ្មោះអ្នកប្រើ ឬ Player ID...',
  exportCsv: 'នាំចេញ CSV',
  exportExcel: 'នាំចេញ Excel',
  colPlayerId: 'Player ID',
  colUsername: 'ឈ្មោះអ្នកប្រើ',
  colTotalDeposits: 'ដាក់ប្រាក់សរុប',
  colTotalWithdrawals: 'ដកប្រាក់សរុប',
  colPendingDeposits: 'ដាក់ប្រាក់រង់ចាំ',
  colPendingWithdrawals: 'ដកប្រាក់រង់ចាំ',
  colDepositCount: 'ចំនួនដាក់ប្រាក់',
  colWithdrawalCount: 'ចំនួនដកប្រាក់',
  colAvailableBalance: 'សមតុល្យអាចប្រើបាន',
  colNetCashFlow: 'លំហូរសុទ្ធ',
  colLastTxDate: 'កាលបរិច្ឆេទប្រតិបត្តិការចុងក្រោយ',
  colActions: 'សកម្មភាព',
  viewDetails: 'មើលព័ត៌មានលម្អិត',
  noRecords: 'មិនមានទិន្នន័យហិរញ្ញវត្ថុសម្រាប់តម្រងនេះទេ។',
  showingPage: 'ទំព័រ',
  prevPage: 'មុន',
  nextPage: 'បន្ទាប់',
  customerModalTitle: 'ព័ត៌មានលម្អិតហិរញ្ញវត្ថុអតិថិជន',
  depositHistoryTitle: 'ប្រវត្តិដាក់ប្រាក់ពេញលេញ',
  withdrawalHistoryTitle: 'ប្រវត្តិដកប្រាក់ពេញលេញ',
  closeBtn: 'បិទ',
  depositReportTitle: 'របាយការណ៍ដាក់ប្រាក់',
  withdrawalReportTitle: 'របាយការណ៍ដកប្រាក់',
  colDepositRef: 'លេខយោងដាក់ប្រាក់',
  colPaymentMethod: 'វិធីសាស្ត្រទូទាត់',
  colAmount: 'ចំនួនទឹកប្រាក់',
  colCurrency: 'រូបិយប័ណ្ណ',
  colTxRef: 'លេខយោងប្រតិបត្តិការ',
  colRequestDate: 'កាលបរិច្ឆេទស្នើសុំ',
  colCompletionDate: 'កាលបរិច្ឆេទបញ្ចប់',
  colStatus: 'ស្ថានភាព',
  colWithdrawalRef: 'លេខយោងដកប្រាក់',
  colMethod: 'វិធីសាស្ត្រដកប្រាក់',
  colRequestedAmount: 'ចំនួនស្នើសុំ',
  colFees: 'ថ្លៃសេវា',
  colNetAmount: 'ចំនួនសុទ្ធ',
  colMaskedDest: 'គោលដៅបិទបាំង',
  filterAll: 'ទាំងអស់',
  filterPending: 'កំពុងរង់ចាំ',
  filterApproved: 'បានអនុម័ត',
  filterProcessing: 'កំពុងដំណើរការ',
  filterCompleted: 'បានបញ្ចប់',
  filterRejected: 'បានបដិសេធ',
  filterFailed: 'បរាជ័យ',
  methodUsdt: 'USDT (TRC20)',
  methodBank: 'ផ្ទេរតាមធនាគារ',
};

const MAP: Record<AdminLang, DashboardReportStrings> = { en: EN, 'zh-CN': ZH, km: KM };

export function dr(lang: AdminLang): DashboardReportStrings {
  return MAP[lang] || EN;
}
