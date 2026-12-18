import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, Line } from 'react-chartjs-2';
import type { ChartData } from 'chart.js';
import autoTable from 'jspdf-autotable';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import { ApiResponseError, Company, Department } from '../../types';
import { isAxiosErrorTypeGuard } from '../../utils/typeGuards';
import { clCard, clInput, clModalPanel, clTd, clTh } from '../../utils/cleanLightUi';
import { daysAgoIso, formatMinutesDuration, todayIso } from '../../utils/formatMinutesDuration';
import {
    createBrandedPdf,
    brandedTable,
    afterTable,
    drawSectionTitle,
    drawKpiRow,
    finalizePdf,
    PDF_LAYOUT,
} from '../../utils/pdfBrand';

export interface AgentReportRow {
    id: number;
    name: string;
    departmentId: number | null;
    departmentName: string | null;
    assigned: number;
    resolved: number;
    open: number;
    overdue: number;
    reopened: number;
    avgFirstResponseMinutes: number | null;
    medianFirstResponseMinutes: number | null;
    avgResolutionMinutes: number | null;
    medianResolutionMinutes: number | null;
    resolvedWithin24hRate: number | null;
    satisfactionAvg: number | null;
    satisfactionCount: number;
    hoursLogged: number;
}

export interface AgentReportSeriesPoint {
    agentId: number;
    period: string;
    resolved: number;
    avgResolutionMinutes: number | null;
}

export interface AgentReportTeam {
    assigned: number;
    resolved: number;
    open: number;
    overdue: number;
    reopened: number;
    avgFirstResponseMinutes: number | null;
    medianFirstResponseMinutes: number | null;
    avgResolutionMinutes: number | null;
    medianResolutionMinutes: number | null;
    resolvedWithin24hRate: number | null;
    satisfactionAvg: number | null;
    satisfactionCount: number;
    hoursLogged: number;
    agentCount: number;
}

interface AgentReportsData {
    agents: AgentReportRow[];
    series: AgentReportSeriesPoint[];
    team: AgentReportTeam;
}

type SortKey =
    | 'name'
    | 'assigned'
    | 'resolved'
    | 'open'
    | 'overdue'
    | 'avgFirstResponseMinutes'
    | 'medianFirstResponseMinutes'
    | 'avgResolutionMinutes'
    | 'medianResolutionMinutes'
    | 'resolvedWithin24hRate'
    | 'satisfactionAvg'
    | 'hoursLogged';

type BarMetric =
    | 'assigned'
    | 'resolved'
    | 'open'
    | 'overdue'
    | 'avgFirstResponseMinutes'
    | 'avgResolutionMinutes'
    | 'resolvedWithin24hRate'
    | 'satisfactionAvg'
    | 'hoursLogged';

type CompareDirection = 'lowerBetter' | 'higherBetter';

const BAR_METRIC_OPTIONS: { key: BarMetric; label: string; direction: CompareDirection }[] = [
    { key: 'assigned', label: 'Asignados', direction: 'higherBetter' },
    { key: 'resolved', label: 'Resueltos', direction: 'higherBetter' },
    { key: 'open', label: 'Abiertos', direction: 'lowerBetter' },
    { key: 'overdue', label: 'Vencidos', direction: 'lowerBetter' },
    { key: 'avgFirstResponseMinutes', label: '1.ª respuesta (prom.)', direction: 'lowerBetter' },
    { key: 'avgResolutionMinutes', label: 'Resolución (prom.)', direction: 'lowerBetter' },
    { key: 'resolvedWithin24hRate', label: '% < 24 h', direction: 'higherBetter' },
    { key: 'satisfactionAvg', label: 'Satisfacción', direction: 'higherBetter' },
    { key: 'hoursLogged', label: 'Horas', direction: 'higherBetter' },
];

const CHART_COLORS = [
    '#2563EB', '#059669', '#D97706', '#DC2626', '#7C3AED',
    '#0891B2', '#CA8A04', '#DB2777', '#4F46E5', '#16A34A',
];

function avgOf(values: Array<number | null | undefined>): number | null {
    const nums = values.filter((v): v is number => v != null && Number.isFinite(v));
    if (nums.length === 0) return null;
    return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function teamBaseline(
    agents: AgentReportRow[],
    team: AgentReportTeam,
    key: keyof AgentReportRow
): number | null {
    // Tiempos / tasas / satisfacción: el backend ya manda promedio de equipo.
    if (key === 'avgFirstResponseMinutes') return team.avgFirstResponseMinutes;
    if (key === 'medianFirstResponseMinutes') return team.medianFirstResponseMinutes;
    if (key === 'avgResolutionMinutes') return team.avgResolutionMinutes;
    if (key === 'medianResolutionMinutes') return team.medianResolutionMinutes;
    if (key === 'resolvedWithin24hRate') return team.resolvedWithin24hRate;
    if (key === 'satisfactionAvg') return team.satisfactionAvg;

    // Volumen / horas: promedio por agente del listado (o total/equipo si hay 1 sola fila).
    const fromList = avgOf(agents.map((a) => a[key] as number | null));
    if (agents.length > 1) return fromList;

    const divisor = Math.max(team.agentCount || 0, agents.length, 1);
    if (key === 'assigned') return team.assigned / divisor;
    if (key === 'resolved') return team.resolved / divisor;
    if (key === 'open') return team.open / divisor;
    if (key === 'overdue') return team.overdue / divisor;
    if (key === 'hoursLogged') return team.hoursLogged / divisor;
    return fromList;
}

function compareClass(
    value: number | null | undefined,
    baseline: number | null,
    direction: CompareDirection
): string {
    if (value == null || baseline == null || !Number.isFinite(value) || !Number.isFinite(baseline)) {
        return 'text-gray-800';
    }
    if (Math.abs(value - baseline) < 0.0001) return 'text-gray-800';
    const better = direction === 'lowerBetter' ? value < baseline : value > baseline;
    return better ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold';
}

function formatPercent(value: number | null | undefined): string {
    if (value == null || !Number.isFinite(value)) return '—';
    return `${value.toFixed(1)} %`;
}

function formatSatisfaction(value: number | null | undefined, count: number): string {
    if (value == null || !Number.isFinite(value)) return '—';
    return `${value.toFixed(2)} (${count})`;
}

function formatHours(value: number | null | undefined): string {
    if (value == null || !Number.isFinite(value)) return '—';
    return `${Number(value).toFixed(1)} h`;
}

function metricNumeric(agent: AgentReportRow, key: BarMetric): number {
    const v = agent[key];
    return v == null || !Number.isFinite(Number(v)) ? 0 : Number(v);
}

function sortValue(agent: AgentReportRow, key: SortKey): number | string {
    if (key === 'name') return agent.name.toLowerCase();
    const v = agent[key];
    return v == null || !Number.isFinite(Number(v)) ? -Infinity : Number(v);
}

const AgentDetailModal: React.FC<{
    agent: AgentReportRow;
    team: AgentReportTeam;
    series: AgentReportSeriesPoint[];
    agents: AgentReportRow[];
    onClose: () => void;
}> = ({ agent, team, series, agents, onClose }) => {
    const agentSeries = series.filter((s) => s.agentId === agent.id);
    const periods = Array.from(new Set(agentSeries.map((s) => s.period))).sort();

    const lineData: ChartData<'line'> = {
        labels: periods,
        datasets: [
            {
                label: 'Resueltos',
                data: periods.map((p) => agentSeries.find((s) => s.period === p)?.resolved ?? 0),
                borderColor: '#2563EB',
                backgroundColor: 'rgba(37, 99, 235, 0.15)',
                tension: 0.3,
                yAxisID: 'y',
            },
            {
                label: 'Resolución prom. (min)',
                data: periods.map((p) => agentSeries.find((s) => s.period === p)?.avgResolutionMinutes ?? null),
                borderColor: '#D97706',
                backgroundColor: 'rgba(217, 119, 6, 0.15)',
                tension: 0.3,
                yAxisID: 'y1',
            },
        ],
    };

    const rows: Array<{
        label: string;
        agentValue: string;
        teamValue: string;
        rawAgent: number | null;
        rawTeam: number | null;
        direction: CompareDirection;
    }> = [
        {
            label: 'Asignados',
            agentValue: String(agent.assigned),
            teamValue: (() => {
                const v = teamBaseline(agents, team, 'assigned');
                return v == null ? '—' : String(Math.round(v * 10) / 10);
            })(),
            rawAgent: agent.assigned,
            rawTeam: teamBaseline(agents, team, 'assigned'),
            direction: 'higherBetter',
        },
        {
            label: 'Resueltos',
            agentValue: String(agent.resolved),
            teamValue: (() => {
                const v = teamBaseline(agents, team, 'resolved');
                return v == null ? '—' : String(Math.round(v * 10) / 10);
            })(),
            rawAgent: agent.resolved,
            rawTeam: teamBaseline(agents, team, 'resolved'),
            direction: 'higherBetter',
        },
        {
            label: 'Abiertos',
            agentValue: String(agent.open),
            teamValue: (() => {
                const v = teamBaseline(agents, team, 'open');
                return v == null ? '—' : String(Math.round(v * 10) / 10);
            })(),
            rawAgent: agent.open,
            rawTeam: teamBaseline(agents, team, 'open'),
            direction: 'lowerBetter',
        },
        {
            label: 'Vencidos',
            agentValue: String(agent.overdue),
            teamValue: (() => {
                const v = teamBaseline(agents, team, 'overdue');
                return v == null ? '—' : String(Math.round(v * 10) / 10);
            })(),
            rawAgent: agent.overdue,
            rawTeam: teamBaseline(agents, team, 'overdue'),
            direction: 'lowerBetter',
        },
        {
            label: '1.ª respuesta (prom.)',
            agentValue: formatMinutesDuration(agent.avgFirstResponseMinutes),
            teamValue: formatMinutesDuration(team.avgFirstResponseMinutes),
            rawAgent: agent.avgFirstResponseMinutes,
            rawTeam: team.avgFirstResponseMinutes,
            direction: 'lowerBetter',
        },
        {
            label: 'Resolución (prom.)',
            agentValue: formatMinutesDuration(agent.avgResolutionMinutes),
            teamValue: formatMinutesDuration(team.avgResolutionMinutes),
            rawAgent: agent.avgResolutionMinutes,
            rawTeam: team.avgResolutionMinutes,
            direction: 'lowerBetter',
        },
        {
            label: '% < 24 h',
            agentValue: formatPercent(agent.resolvedWithin24hRate),
            teamValue: formatPercent(team.resolvedWithin24hRate),
            rawAgent: agent.resolvedWithin24hRate,
            rawTeam: team.resolvedWithin24hRate,
            direction: 'higherBetter',
        },
        {
            label: 'Satisfacción',
            agentValue: formatSatisfaction(agent.satisfactionAvg, agent.satisfactionCount),
            teamValue: formatSatisfaction(team.satisfactionAvg, team.satisfactionCount),
            rawAgent: agent.satisfactionAvg,
            rawTeam: team.satisfactionAvg,
            direction: 'higherBetter',
        },
        {
            label: 'Horas',
            agentValue: formatHours(agent.hoursLogged),
            teamValue: formatHours(teamBaseline(agents, team, 'hoursLogged')),
            rawAgent: agent.hoursLogged,
            rawTeam: teamBaseline(agents, team, 'hoursLogged'),
            direction: 'higherBetter',
        },
    ];

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex justify-center items-center z-50 p-4">
            <div className={`${clModalPanel} max-w-3xl p-6`}>
                <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-3 mb-4">
                    <div>
                        <h2 className="text-2xl font-bold text-gray-900">{agent.name}</h2>
                        <p className="text-sm text-gray-500">
                            {agent.departmentName || 'Sin departamento'} · comparado con el promedio del equipo
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="text-gray-500 hover:text-gray-800 text-sm font-semibold"
                    >
                        Cerrar
                    </button>
                </div>

                <div className="overflow-x-auto mb-6">
                    <table className="min-w-full divide-y divide-gray-100">
                        <thead className="bg-gray-50/90">
                            <tr>
                                <th className={clTh}>Métrica</th>
                                <th className={`${clTh} text-right`}>Agente</th>
                                <th className={`${clTh} text-right`}>Prom. equipo</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {rows.map((row) => (
                                <tr key={row.label}>
                                    <td className={clTd}>{row.label}</td>
                                    <td className={`${clTd} text-right tabular-nums ${compareClass(row.rawAgent, row.rawTeam, row.direction)}`}>
                                        {row.agentValue}
                                    </td>
                                    <td className={`${clTd} text-right tabular-nums text-gray-600`}>
                                        {row.teamValue}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <h3 className="text-lg font-semibold text-gray-900 mb-3">Evolución</h3>
                {periods.length === 0 ? (
                    <p className="text-sm text-gray-500 py-6 text-center">Sin datos de evolución en el período.</p>
                ) : (
                    <div className="h-64">
                        <Line
                            data={lineData}
                            options={{
                                maintainAspectRatio: false,
                                scales: {
                                    y: { type: 'linear', position: 'left', title: { display: true, text: 'Resueltos' } },
                                    y1: {
                                        type: 'linear',
                                        position: 'right',
                                        grid: { drawOnChartArea: false },
                                        title: { display: true, text: 'Minutos' },
                                    },
                                },
                            }}
                        />
                    </div>
                )}
            </div>
        </div>
    );
};

const AgentReportsTab: React.FC = () => {
    const { user } = useAuth();
    const isAgent = user?.role === 'agent';

    const [filters, setFilters] = useState({
        startDate: daysAgoIso(30),
        endDate: todayIso(),
        departmentId: '',
        companyId: '',
        groupBy: 'week' as 'week' | 'month',
    });
    const [departments, setDepartments] = useState<Department[]>([]);
    const [companies, setCompanies] = useState<Company[]>([]);
    const [data, setData] = useState<AgentReportsData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [sortKey, setSortKey] = useState<SortKey>('resolved');
    const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
    const [barMetric, setBarMetric] = useState<BarMetric>('resolved');
    const [selectedSeriesAgentIds, setSelectedSeriesAgentIds] = useState<number[]>([]);
    const [detailAgent, setDetailAgent] = useState<AgentReportRow | null>(null);
    const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);

    useEffect(() => {
        const loadFilters = async () => {
            try {
                const [deptRes, companyRes] = await Promise.all([
                    api.get('/api/departments'),
                    api.get('/api/companies').catch(() => ({ data: { data: [] } })),
                ]);
                setDepartments(deptRes.data.data || []);
                setCompanies(companyRes.data.data || []);
            } catch {
                // Filtros opcionales: la pestaña igual funciona sin ellos.
            }
        };
        loadFilters();
    }, []);

    const fetchData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams();
            params.append('startDate', filters.startDate);
            params.append('endDate', filters.endDate);
            params.append('groupBy', filters.groupBy);
            if (filters.departmentId) params.append('departmentId', filters.departmentId);
            if (filters.companyId) params.append('companyId', filters.companyId);

            const res = await api.get(`/api/reports/agents?${params.toString()}`);
            const payload = res.data.data as AgentReportsData;
            setData(payload);

            setSelectedSeriesAgentIds((prev) => {
                const ids = (payload.agents || []).map((a) => a.id);
                if (ids.length === 0) return [];
                const kept = prev.filter((id) => ids.includes(id));
                if (kept.length > 0) return kept;
                return ids.slice(0, Math.min(5, ids.length));
            });
        } catch (err) {
            const message = isAxiosErrorTypeGuard(err)
                ? (err.response?.data as ApiResponseError)?.message || 'Error al cargar el reporte por agente.'
                : 'Error inesperado.';
            setError(message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [filters]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const handleFilterChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFilters((prev) => ({ ...prev, [name]: value }));
    };

    const handleSort = (key: SortKey) => {
        if (sortKey === key) {
            setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortKey(key);
            setSortDir(key === 'name' ? 'asc' : 'desc');
        }
    };

    const sortedAgents = useMemo(() => {
        if (!data) return [];
        const list = [...data.agents];
        list.sort((a, b) => {
            const va = sortValue(a, sortKey);
            const vb = sortValue(b, sortKey);
            if (typeof va === 'string' && typeof vb === 'string') {
                return sortDir === 'asc' ? va.localeCompare(vb, 'es') : vb.localeCompare(va, 'es');
            }
            const na = Number(va);
            const nb = Number(vb);
            return sortDir === 'asc' ? na - nb : nb - na;
        });
        return list;
    }, [data, sortKey, sortDir]);

    const barChartData: ChartData<'bar'> = useMemo(() => {
        if (!data) return { labels: [], datasets: [] };
        const metricMeta = BAR_METRIC_OPTIONS.find((m) => m.key === barMetric)!;
        return {
            labels: sortedAgents.map((a) => a.name),
            datasets: [
                {
                    label: metricMeta.label,
                    data: sortedAgents.map((a) => metricNumeric(a, barMetric)),
                    backgroundColor: '#2563EB',
                },
            ],
        };
    }, [data, sortedAgents, barMetric]);

    const periods = useMemo(() => {
        if (!data) return [] as string[];
        return Array.from(new Set(data.series.map((s) => s.period))).sort();
    }, [data]);

    const lineChartData: ChartData<'line'> = useMemo(() => {
        if (!data) return { labels: [], datasets: [] };
        const agentsById = new Map(data.agents.map((a) => [a.id, a]));
        return {
            labels: periods,
            datasets: selectedSeriesAgentIds.map((agentId, idx) => {
                const agent = agentsById.get(agentId);
                return {
                    label: agent?.name || `Agente ${agentId}`,
                    data: periods.map((period) => {
                        const point = data.series.find((s) => s.agentId === agentId && s.period === period);
                        return point?.resolved ?? 0;
                    }),
                    borderColor: CHART_COLORS[idx % CHART_COLORS.length],
                    backgroundColor: 'transparent',
                    tension: 0.3,
                };
            }),
        };
    }, [data, periods, selectedSeriesAgentIds]);

    const toggleSeriesAgent = (agentId: number) => {
        setSelectedSeriesAgentIds((prev) =>
            prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
        );
    };

    const sortIndicator = (key: SortKey) => {
        if (sortKey !== key) return '';
        return sortDir === 'asc' ? ' ↑' : ' ↓';
    };

    const exportExcel = async () => {
        if (!data) return;
        setExporting('excel');
        try {
            // Carga diferida: exceljs pesa ~1 MB y solo se usa al exportar.
            const ExcelJS = (await import('exceljs')).default;
            const workbook = new ExcelJS.Workbook();
            workbook.creator = 'Sistema de Tickets Bacar';
            workbook.created = new Date();

            const ranking = workbook.addWorksheet('Ranking');
            ranking.columns = [
                { header: 'Agente', key: 'name', width: 28 },
                { header: 'Departamento', key: 'department', width: 20 },
                { header: 'Asignados', key: 'assigned', width: 12 },
                { header: 'Resueltos', key: 'resolved', width: 12 },
                { header: 'Abiertos', key: 'open', width: 12 },
                { header: 'Vencidos', key: 'overdue', width: 12 },
                { header: '1.ª resp. prom.', key: 'avgFr', width: 16 },
                { header: '1.ª resp. mediana', key: 'medFr', width: 16 },
                { header: 'Resol. prom.', key: 'avgRes', width: 14 },
                { header: 'Resol. mediana', key: 'medRes', width: 14 },
                { header: '% < 24 h', key: 'pct24', width: 12 },
                { header: 'Satisfacción', key: 'sat', width: 14 },
                { header: 'Horas', key: 'hours', width: 10 },
            ];
            ranking.getRow(1).font = { bold: true };

            sortedAgents.forEach((agent) => {
                ranking.addRow({
                    name: agent.name,
                    department: agent.departmentName || '',
                    assigned: agent.assigned,
                    resolved: agent.resolved,
                    open: agent.open,
                    overdue: agent.overdue,
                    avgFr: formatMinutesDuration(agent.avgFirstResponseMinutes),
                    medFr: formatMinutesDuration(agent.medianFirstResponseMinutes),
                    avgRes: formatMinutesDuration(agent.avgResolutionMinutes),
                    medRes: formatMinutesDuration(agent.medianResolutionMinutes),
                    pct24: agent.resolvedWithin24hRate == null ? '' : agent.resolvedWithin24hRate,
                    sat: agent.satisfactionAvg == null ? '' : agent.satisfactionAvg,
                    hours: agent.hoursLogged,
                });
            });

            const evolution = workbook.addWorksheet('Evolución');
            evolution.columns = [
                { header: 'Agente', key: 'name', width: 28 },
                { header: 'Período', key: 'period', width: 14 },
                { header: 'Resueltos', key: 'resolved', width: 12 },
                { header: 'Resolución prom.', key: 'avgRes', width: 18 },
            ];
            evolution.getRow(1).font = { bold: true };

            const agentsById = new Map(data.agents.map((a) => [a.id, a.name]));
            [...data.series]
                .sort((a, b) => a.period.localeCompare(b.period) || a.agentId - b.agentId)
                .forEach((point) => {
                    evolution.addRow({
                        name: agentsById.get(point.agentId) || `Agente ${point.agentId}`,
                        period: point.period,
                        resolved: point.resolved,
                        avgRes: formatMinutesDuration(point.avgResolutionMinutes),
                    });
                });

            const buffer = await workbook.xlsx.writeBuffer();
            const blob = new Blob([buffer], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `reporte-agentes-${filters.startDate}_${filters.endDate}.xlsx`;
            link.click();
            URL.revokeObjectURL(url);
            toast.success('Excel generado correctamente.');
        } catch (err) {
            console.error(err);
            toast.error('No se pudo generar el Excel.');
        } finally {
            setExporting(null);
        }
    };

    const exportPdf = async () => {
        if (!data) return;
        setExporting('pdf');
        try {
            const subtitle = `Rango: ${filters.startDate} a ${filters.endDate} · Agrupado por ${filters.groupBy === 'month' ? 'mes' : 'semana'}`;
            const totalAssigned = sortedAgents.reduce((acc, a) => acc + a.assigned, 0);
            const totalResolved = sortedAgents.reduce((acc, a) => acc + a.resolved, 0);
            const generatedBy =
                [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || user?.username;

            const doc = await createBrandedPdf({
                title: 'Reporte por agente',
                subtitle,
                orientation: 'landscape',
            });
            let y = PDF_LAYOUT.contentTop;

            y = drawKpiRow(
                doc,
                [
                    { label: 'Agentes', value: sortedAgents.length },
                    { label: 'Asignados', value: totalAssigned },
                    { label: 'Resueltos', value: totalResolved },
                ],
                y
            );

            y = drawSectionTitle(doc, 'Métricas por agente', y);
            autoTable(
                doc,
                brandedTable({
                    startY: y,
                    head: [[
                        'Agente',
                        'Asig.',
                        'Res.',
                        'Ab.',
                        'Venc.',
                        '1.ª prom.',
                        '1.ª med.',
                        'Res. prom.',
                        'Res. med.',
                        '% < 24 h',
                        'Sat.',
                        'Horas',
                    ]],
                    body: sortedAgents.map((agent) => [
                        agent.name,
                        String(agent.assigned),
                        String(agent.resolved),
                        String(agent.open),
                        String(agent.overdue),
                        formatMinutesDuration(agent.avgFirstResponseMinutes),
                        formatMinutesDuration(agent.medianFirstResponseMinutes),
                        formatMinutesDuration(agent.avgResolutionMinutes),
                        formatMinutesDuration(agent.medianResolutionMinutes),
                        formatPercent(agent.resolvedWithin24hRate),
                        formatSatisfaction(agent.satisfactionAvg, agent.satisfactionCount),
                        formatHours(agent.hoursLogged),
                    ]),
                    columnStyles: {
                        1: {halign: 'right' },
                        2: {halign: 'right' },
                        3: {halign: 'right' },
                        4: {halign: 'right' },
                        5: {halign: 'right' },
                        6: {halign: 'right' },
                        7: {halign: 'right' },
                        8: {halign: 'right' },
                        9: {halign: 'right' },
                        10: {halign: 'right' },
                        11: {halign: 'right' },
                    },
                    styles: { fontSize: 8, cellPadding: 2 },
                })
            );
            afterTable(doc);

            finalizePdf(
                doc,
                `reporte-agentes-${filters.startDate}_${filters.endDate}.pdf`,
                generatedBy ? { generatedBy } : {}
            );
            toast.success('PDF generado correctamente.');
        } catch (err) {
            console.error(err);
            toast.error('No se pudo generar el PDF.');
        } finally {
            setExporting(null);
        }
    };

    const renderSortableTh = (label: string, key: SortKey, align: 'left' | 'right' = 'right') => (
        <th
            className={`${clTh} ${align === 'right' ? 'text-right' : 'text-left'} cursor-pointer select-none hover:text-gray-800`}
            onClick={() => handleSort(key)}
        >
            {label}{sortIndicator(key)}
        </th>
    );

    if (loading && !data) {
        return <div className="p-8 text-center text-gray-600">Cargando reporte por agente...</div>;
    }

    if (error && !data) {
        return (
            <div className="p-8 text-center">
                <p className="text-red-500 mb-4">{error}</p>
                <button
                    type="button"
                    onClick={fetchData}
                    className="bg-blue-600 text-white px-4 py-2 rounded-xl font-semibold"
                >
                    Reintentar
                </button>
            </div>
        );
    }

    if (!data) {
        return <div className="p-8 text-center text-gray-500">No hay datos para mostrar.</div>;
    }

    const { team, agents } = data;

    return (
        <div className="space-y-6">
            {isAgent && (
                <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                    Estás viendo tu rendimiento comparado con el promedio del equipo.
                </div>
            )}

            <div className={`${clCard} p-6`}>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        fetchData();
                    }}
                    className="space-y-4"
                >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                        <div>
                            <label htmlFor="agentStartDate" className="block text-sm font-medium text-gray-700">Desde</label>
                            <input
                                type="date"
                                id="agentStartDate"
                                name="startDate"
                                value={filters.startDate}
                                onChange={handleFilterChange}
                                className={`mt-1 block w-full ${clInput}`}
                            />
                        </div>
                        <div>
                            <label htmlFor="agentEndDate" className="block text-sm font-medium text-gray-700">Hasta</label>
                            <input
                                type="date"
                                id="agentEndDate"
                                name="endDate"
                                value={filters.endDate}
                                onChange={handleFilterChange}
                                className={`mt-1 block w-full ${clInput}`}
                            />
                        </div>
                        <div>
                            <label htmlFor="agentDepartmentId" className="block text-sm font-medium text-gray-700">Departamento</label>
                            <select
                                id="agentDepartmentId"
                                name="departmentId"
                                value={filters.departmentId}
                                onChange={handleFilterChange}
                                className={`mt-1 block w-full ${clInput}`}
                            >
                                <option value="">Todos</option>
                                {departments.map((d) => (
                                    <option key={d.id} value={d.id}>{d.name}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="agentCompanyId" className="block text-sm font-medium text-gray-700">Empresa</label>
                            <select
                                id="agentCompanyId"
                                name="companyId"
                                value={filters.companyId}
                                onChange={handleFilterChange}
                                className={`mt-1 block w-full ${clInput}`}
                            >
                                <option value="">Todas</option>
                                {companies.map((c) => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="agentGroupBy" className="block text-sm font-medium text-gray-700">Agrupar por</label>
                            <select
                                id="agentGroupBy"
                                name="groupBy"
                                value={filters.groupBy}
                                onChange={handleFilterChange}
                                className={`mt-1 block w-full ${clInput}`}
                            >
                                <option value="week">Semana</option>
                                <option value="month">Mes</option>
                            </select>
                        </div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                        <button
                            type="button"
                            onClick={exportExcel}
                            disabled={!!exporting || sortedAgents.length === 0}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 px-4 rounded-xl disabled:opacity-60"
                        >
                            {exporting === 'excel' ? 'Generando...' : 'Exportar Excel'}
                        </button>
                        <button
                            type="button"
                            onClick={exportPdf}
                            disabled={!!exporting || sortedAgents.length === 0}
                            className="bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 px-4 rounded-xl disabled:opacity-60"
                        >
                            {exporting === 'pdf' ? 'Generando...' : 'Exportar PDF'}
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-5 rounded-xl disabled:opacity-60"
                        >
                            {loading ? 'Actualizando...' : 'Aplicar filtros'}
                        </button>
                    </div>
                </form>
            </div>

            <div className={`${clCard} overflow-hidden`}>
                <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xl font-semibold text-gray-900">
                        {isAgent ? 'Tu rendimiento' : 'Ranking por agente'}
                    </h2>
                    <p className="text-xs text-gray-500">
                        Verde = mejor que el promedio del equipo · Rojo = peor · Clic en una fila para el detalle
                    </p>
                </div>
                <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-100">
                        <thead className="bg-gray-50/90">
                            <tr>
                                {renderSortableTh('Agente', 'name', 'left')}
                                {renderSortableTh('Asignados', 'assigned')}
                                {renderSortableTh('Resueltos', 'resolved')}
                                {renderSortableTh('Abiertos', 'open')}
                                {renderSortableTh('Vencidos', 'overdue')}
                                {renderSortableTh('1.ª resp. prom.', 'avgFirstResponseMinutes')}
                                {renderSortableTh('1.ª resp. med.', 'medianFirstResponseMinutes')}
                                {renderSortableTh('Resol. prom.', 'avgResolutionMinutes')}
                                {renderSortableTh('Resol. med.', 'medianResolutionMinutes')}
                                {renderSortableTh('% < 24 h', 'resolvedWithin24hRate')}
                                {renderSortableTh('Satisfacción', 'satisfactionAvg')}
                                {renderSortableTh('Horas', 'hoursLogged')}
                            </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-100">
                            {sortedAgents.length === 0 ? (
                                <tr>
                                    <td colSpan={12} className={`${clTd} text-center text-gray-500`}>
                                        No hay agentes con datos para estos filtros.
                                    </td>
                                </tr>
                            ) : (
                                sortedAgents.map((agent) => (
                                    <tr
                                        key={agent.id}
                                        className="hover:bg-gray-50/80 cursor-pointer transition-colors"
                                        onClick={() => setDetailAgent(agent)}
                                    >
                                        <td className={`${clTd} font-medium text-gray-900`}>
                                            <div>{agent.name}</div>
                                            {agent.departmentName && (
                                                <div className="text-xs text-gray-500 font-normal">{agent.departmentName}</div>
                                            )}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.assigned, teamBaseline(agents, team, 'assigned'), 'higherBetter')}`}>
                                            {agent.assigned}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.resolved, teamBaseline(agents, team, 'resolved'), 'higherBetter')}`}>
                                            {agent.resolved}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.open, teamBaseline(agents, team, 'open'), 'lowerBetter')}`}>
                                            {agent.open}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.overdue, teamBaseline(agents, team, 'overdue'), 'lowerBetter')}`}>
                                            {agent.overdue}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.avgFirstResponseMinutes, team.avgFirstResponseMinutes, 'lowerBetter')}`}>
                                            {formatMinutesDuration(agent.avgFirstResponseMinutes)}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.medianFirstResponseMinutes, team.medianFirstResponseMinutes, 'lowerBetter')}`}>
                                            {formatMinutesDuration(agent.medianFirstResponseMinutes)}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.avgResolutionMinutes, team.avgResolutionMinutes, 'lowerBetter')}`}>
                                            {formatMinutesDuration(agent.avgResolutionMinutes)}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.medianResolutionMinutes, team.medianResolutionMinutes, 'lowerBetter')}`}>
                                            {formatMinutesDuration(agent.medianResolutionMinutes)}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.resolvedWithin24hRate, team.resolvedWithin24hRate, 'higherBetter')}`}>
                                            {formatPercent(agent.resolvedWithin24hRate)}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.satisfactionAvg, team.satisfactionAvg, 'higherBetter')}`}>
                                            {formatSatisfaction(agent.satisfactionAvg, agent.satisfactionCount)}
                                        </td>
                                        <td className={`${clTd} text-right tabular-nums ${compareClass(agent.hoursLogged, teamBaseline(agents, team, 'hoursLogged'), 'higherBetter')}`}>
                                            {formatHours(agent.hoursLogged)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {!isAgent && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className={`${clCard} p-6`}>
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 border-b border-gray-100 pb-3">
                            <h2 className="text-xl font-semibold text-gray-900">Comparativa</h2>
                            <select
                                value={barMetric}
                                onChange={(e) => setBarMetric(e.target.value as BarMetric)}
                                className={clInput}
                                style={{ maxWidth: 240 }}
                            >
                                {BAR_METRIC_OPTIONS.map((opt) => (
                                    <option key={opt.key} value={opt.key}>{opt.label}</option>
                                ))}
                            </select>
                        </div>
                        <div className="h-80">
                            <Bar
                                data={barChartData}
                                options={{
                                    maintainAspectRatio: false,
                                    plugins: { legend: { display: false } },
                                    scales: {
                                        x: { ticks: { maxRotation: 45, minRotation: 0, autoSkip: true, maxTicksLimit: 12 } },
                                    },
                                }}
                            />
                        </div>
                    </div>

                    <div className={`${clCard} p-6`}>
                        <div className="mb-4 border-b border-gray-100 pb-3">
                            <h2 className="text-xl font-semibold text-gray-900 mb-2">Evolución de resueltos</h2>
                            <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto">
                                {agents.map((agent) => {
                                    const active = selectedSeriesAgentIds.includes(agent.id);
                                    return (
                                        <button
                                            key={agent.id}
                                            type="button"
                                            onClick={() => toggleSeriesAgent(agent.id)}
                                            className={`text-xs px-2.5 py-1 rounded-lg border ${
                                                active
                                                    ? 'bg-blue-600 text-white border-blue-600'
                                                    : 'bg-white text-gray-700 border-gray-200 hover:border-blue-300'
                                            }`}
                                        >
                                            {agent.name}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        <div className="h-80">
                            {selectedSeriesAgentIds.length === 0 ? (
                                <p className="text-sm text-gray-500 text-center py-16">Seleccioná al menos un agente.</p>
                            ) : (
                                <Line
                                    data={lineChartData}
                                    options={{
                                        maintainAspectRatio: false,
                                        plugins: { legend: { position: 'bottom' } },
                                    }}
                                />
                            )}
                        </div>
                    </div>
                </div>
            )}

            {isAgent && detailAgent == null && sortedAgents[0] && (
                <div className={`${clCard} p-6`}>
                    <h2 className="text-xl font-semibold text-gray-900 mb-4 border-b border-gray-100 pb-2">
                        Tu evolución
                    </h2>
                    <div className="h-72">
                        <Line
                            data={{
                                labels: periods,
                                datasets: [
                                    {
                                        label: 'Resueltos',
                                        data: periods.map((period) => {
                                            const point = data.series.find(
                                                (s) => s.agentId === sortedAgents[0].id && s.period === period
                                            );
                                            return point?.resolved ?? 0;
                                        }),
                                        borderColor: '#2563EB',
                                        backgroundColor: 'rgba(37, 99, 235, 0.15)',
                                        tension: 0.3,
                                        fill: true,
                                    },
                                ],
                            }}
                            options={{ maintainAspectRatio: false }}
                        />
                    </div>
                </div>
            )}

            {detailAgent && (
                <AgentDetailModal
                    agent={detailAgent}
                    team={team}
                    series={data.series}
                    agents={agents}
                    onClose={() => setDetailAgent(null)}
                />
            )}
        </div>
    );
};

export default AgentReportsTab;
