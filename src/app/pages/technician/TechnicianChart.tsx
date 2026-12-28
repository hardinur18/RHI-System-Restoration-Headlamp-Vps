import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
const COLORS = ['#10B981', '#3B82F6', '#F59E0B', '#EF4444', '#6B7280'];

export type ChartProps =
  | { kind: 'trend'; data: { date: string; fullDate: string; Selesai: number; Terjadwal: number; Proses: number; Batal: number }[] }
  | { kind: 'distribution'; data: { name: string; value: number }[] };

export default function TechnicianChart(props: ChartProps) {
  if (props.kind === 'trend') return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={props.data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
        <defs key="defs">
          <linearGradient key="selesai" id="colorSelesai" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10B981" stopOpacity={0.8} />
            <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
          </linearGradient>
          <linearGradient key="proses" id="colorProses" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.8} />
            <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
          </linearGradient>
          <linearGradient key="terjadwal" id="colorTerjadwal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.8} />
            <stop offset="95%" stopColor="#F59E0B" stopOpacity={0} />
          </linearGradient>
          <linearGradient key="batal" id="colorBatal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#EF4444" stopOpacity={0.8} />
            <stop offset="95%" stopColor="#EF4444" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
        <XAxis
          dataKey="date"
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 10, fill: '#64748B' }}
          dy={10}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 10, fill: '#64748B' }}
        />
        <Tooltip
          contentStyle={{
            borderRadius: '8px',
            border: '1px solid #E2E8F0',
            boxShadow: '0 4px 12px -4px rgb(15 23 42 / 0.18)',
          }}
          labelStyle={{ fontSize: '12px', fontWeight: 'bold', color: '#1E293B' }}
        />
        <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
        <Area isAnimationActive={false} type="monotone" dataKey="Batal" stackId="1" stroke="#EF4444" fill="url(#colorBatal)" />
        <Area isAnimationActive={false} type="monotone" dataKey="Terjadwal" stackId="1" stroke="#F59E0B" fill="url(#colorTerjadwal)" />
        <Area isAnimationActive={false} type="monotone" dataKey="Proses" stackId="1" stroke="#3B82F6" fill="url(#colorProses)" />
        <Area isAnimationActive={false} type="monotone" dataKey="Selesai" stackId="1" stroke="#10B981" fill="url(#colorSelesai)" />
      </AreaChart>
    </ResponsiveContainer>
  );
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie isAnimationActive={false}
          data={props.data}
          cx="50%"
          cy="50%"
          innerRadius={60}
          outerRadius={80}
          paddingAngle={5}
          dataKey="value"
        >
          {props.data.map((entry, index) => (
            <Cell key={`cell-${entry.name}-${index}`} fill={COLORS[index % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip />
        <Legend verticalAlign="bottom" height={36} iconType="circle" />
      </PieChart>
    </ResponsiveContainer>
  );
}
