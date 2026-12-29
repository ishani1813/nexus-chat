import { useState, useEffect, type ReactNode } from "react";
import { formatUptime } from "../utils/helpers";
import type { Metrics } from "../types";

const HISTORY_LEN=20;
interface SparkProps {data:number[];color:string;height?:number;}
function Spark({data,color,height=40}:SparkProps) {
  if(!data||data.length<2)return null;
  const W=200,H=height,min=Math.min(...data),max=Math.max(...data)||1;
  const pts=data.map((v,i)=>`${(i/(data.length-1)*W).toFixed(1)},${(H-((v-min)/(max-min||1))*H*.85-H*.08).toFixed(1)}`);
  return <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height}} preserveAspectRatio="none"><polygon points={[...pts,`${W},${H}`,`0,${H}`].join(" ")} fill={color} fillOpacity={.1}/><polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={2}/></svg>;
}
function KpiCard({label,value,sparkData,sparkColor}:{label:string;value:string|number;sparkData?:number[];sparkColor?:string}) {
  return <div className="nc-kpi"><div className="nc-kpi-label">{label}</div><div className="nc-kpi-value">{value}</div>{sparkData&&sparkData.length>=2&&<div style={{marginTop:10}}><Spark data={sparkData} color={sparkColor||"#9a7bff"}/></div>}</div>;
}
function ChartCard({title,children}:{title:string;children:ReactNode}) {
  return <div className="nc-chart-card"><div className="nc-chart-title">{title}</div>{children}</div>;
}
function EmptyChartState(){return <div style={{height:90,display:"grid",placeItems:"center",color:"var(--subtle)",fontSize:11}}>Waiting for metrics snapshots…</div>;}
interface MetricsDashboardProps {metrics:Metrics|null;onBack:()=>void;}
export function MetricsDashboard({metrics,onBack}:MetricsDashboardProps) {
  const [latHist,setLatHist]=useState<number[]>([]);
  const [msgsHist,setMsgsHist]=useState<number[]>([]);
  const [compHist,setCompHist]=useState<number[]>([]);
  useEffect(()=>{
    if(!metrics)return;
    setLatHist(prev=>[...prev.slice(-(HISTORY_LEN-1)),metrics.avgLatency]);
    setMsgsHist(prev=>[...prev.slice(-(HISTORY_LEN-1)),metrics.msgsPerHour]);
    setCompHist(prev=>[...prev.slice(-(HISTORY_LEN-1)),metrics.compressionRatio]);
  },[metrics]);
  const total=(metrics?.successfulDeliveries??0)+(metrics?.failedDeliveries??0);
  const deliveryRate=total>0?`${((metrics!.successfulDeliveries/total)*100).toFixed(1)}%`:"—";
  return <section className="nc-dashboard">
    <header className="nc-dashboard-heading">
      <div><div className="nc-auth-kicker" style={{marginBottom:8}}>SYSTEM INSIGHTS</div><h1>Performance overview</h1><p>Live telemetry from your Nexus Chat server.</p></div>
      <button className="nc-back-btn" onClick={onBack}>← Back to conversation</button>
    </header>
    <div className="nc-dashboard-grid">
      <KpiCard label="Messages / hour" value={metrics?metrics.msgsPerHour.toLocaleString():"—"} sparkData={msgsHist}/>
      <KpiCard label="Average fan-out" value={metrics?`${metrics.avgLatency} ms`:"—"} sparkData={latHist} sparkColor="#55d6a2"/>
      <KpiCard label="Compression ratio" value={metrics?`${metrics.compressionRatio}%`:"—"} sparkData={compHist} sparkColor="#c09aff"/>
      <KpiCard label="Connected users" value={metrics?.connectedUsers??"—"}/>
      <KpiCard label="Delivery success" value={deliveryRate}/>
      <KpiCard label="Server uptime" value={metrics?formatUptime(metrics.uptimeSeconds):"—"}/>
    </div>
    <div className="nc-chart-grid">
      <ChartCard title="MESSAGE DELIVERY · FAN-OUT LATENCY">
        {latHist.length>=2?<><Spark data={latHist} color="#9a7bff" height={110}/><div style={{fontSize:10,color:"var(--muted)",marginTop:8}}>Latest snapshot: <strong style={{color:"#cbbcff"}}>{latHist[latHist.length-1]} ms</strong> · {latHist.length} samples</div></>:<EmptyChartState/>}
      </ChartCard>
      <ChartCard title="BANDWIDTH · COMPRESSION RATIO">
        {compHist.length>=2?<><Spark data={compHist} color="#55d6a2" height={110}/><div style={{fontSize:10,color:"var(--muted)",marginTop:8}}>Latest snapshot: <strong style={{color:"var(--success)"}}>{compHist[compHist.length-1]}%</strong></div></>:<EmptyChartState/>}
      </ChartCard>
    </div>
    {metrics&&<div style={{marginTop:17,padding:"13px 15px",border:"1px solid var(--border)",borderRadius:12,color:"var(--muted)",fontSize:11}}> <strong style={{color:"#e5dfff"}}>{metrics.totalMessages.toLocaleString()}</strong> total messages <span style={{opacity:.4}}>·</span> <strong style={{color:"#e5dfff"}}>{metrics.activeRooms}</strong> active rooms <span style={{opacity:.4}}>·</span> <strong style={{color:"#e5dfff"}}>{metrics.successfulDeliveries.toLocaleString()}</strong> successful deliveries</div>}
  </section>;
}
