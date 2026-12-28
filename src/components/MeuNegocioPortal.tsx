import { useMemo, useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Globe2, ImagePlus, LayoutDashboard, Palette, ShieldCheck, Sparkles, Store, WandSparkles } from 'lucide-react';

type PlanKey = 'essencial' | 'profissional' | 'premium';
type FormState = {
  businessName: string; niche: string; city: string; state: string; whatsapp: string;
  email: string; description: string; instagram: string; address: string; products: string;
};
const plans: Array<{ id: PlanKey; name: string; price: string; limit: string; features: string[]; featured?: boolean }> = [
  { id: 'essencial', name: 'Essencial', price: '49,90', limit: 'Até 50 produtos ou serviços', features: ['Site profissional', 'Catálogo digital', 'Botão direto para WhatsApp', 'Endereço e redes sociais'] },
  { id: 'profissional', name: 'Profissional', price: '89,90', limit: 'Até 300 produtos ou serviços', featured: true, features: ['Tudo do Essencial', 'Pedidos e orçamentos', 'Captação de contatos', 'Mais gerações com IA'] },
  { id: 'premium', name: 'Premium', price: '149,00', limit: 'Até 1.000 produtos ou serviços', features: ['Tudo do Profissional', 'Recursos avançados de IA', 'Campanhas e relatórios', 'Maior limite mensal'] },
];
const initialForm: FormState = { businessName: '', niche: '', city: '', state: 'PI', whatsapp: '', email: '', description: '', instagram: '', address: '', products: '' };

export function MeuNegocioPortal() {
  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState<PlanKey>('essencial');
  const [form, setForm] = useState<FormState>(initialForm);
  const [saved, setSaved] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const selectedPlan = useMemo(() => plans.find((item) => item.id === plan)!, [plan]);
  const update = (key: keyof FormState, value: string) => { setForm((current) => ({ ...current, [key]: value })); setSaved(false); };
  const inputClass = 'w-full rounded-xl border border-white/10 bg-[#101722] px-4 py-3 text-sm text-white outline-none transition focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/10 placeholder:text-slate-500';
  const labelClass = 'mb-2 block text-xs font-semibold uppercase tracking-[.12em] text-slate-400';
  const canContinue = step === 0 ? form.businessName.trim().length > 1 && form.niche.trim().length > 1 && form.city.trim().length > 1 : true;

  return <main className="min-h-screen bg-[#080d16] text-slate-100">
    <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-6 lg:px-8">
      <a href="/meu-negocio" className="flex items-center gap-3 no-underline">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-blue-600 text-[#07111e]"><Store size={21}/></span>
        <span><strong className="block text-base tracking-tight text-white">MeuNegócio Digital</strong><small className="text-xs text-slate-400">Sua presença digital, simplificada.</small></span>
      </a>
      <button onClick={() => setShowLogin((v) => !v)} className="rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-white/5">{showLogin ? 'Fechar acesso' : 'Já tenho uma conta'}</button>
    </header>

    {showLogin ? <section className="mx-auto max-w-md px-5 pb-24 pt-10">
      <div className="rounded-3xl border border-white/10 bg-[#101722] p-7 shadow-2xl">
        <ShieldCheck className="mb-4 text-cyan-300" size={28}/><h1 className="text-2xl font-semibold text-white">Acesso do assinante</h1>
        <p className="mt-2 text-sm leading-6 text-slate-400">A autenticação do portal está em desenvolvimento. Nenhuma senha será solicitada ou armazenada nesta prévia.</p>
        <button onClick={() => setShowLogin(false)} className="mt-6 w-full rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950">Voltar ao cadastro</button>
      </div>
    </section> : <>
      <section className="mx-auto grid max-w-7xl gap-12 px-5 pb-12 pt-10 lg:grid-cols-[1.05fr_.95fr] lg:items-center lg:px-8 lg:pb-20 lg:pt-16">
        <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-300/20 bg-cyan-300/10 px-3 py-1.5 text-xs font-semibold text-cyan-200"><Sparkles size={14}/> Seu negócio pronto para aparecer na internet</div>
          <h1 className="max-w-2xl text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-6xl">Seu site e catálogo digital, <span className="text-cyan-300">sem complicação.</span></h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-slate-400">Apresente seus produtos, receba contatos pelo WhatsApp e tenha uma vitrine profissional que trabalha pelo seu negócio.</p>
          <div className="mt-8 flex flex-wrap gap-5 text-sm text-slate-300"><span className="flex items-center gap-2"><Check size={16} className="text-cyan-300"/> Fácil de configurar</span><span className="flex items-center gap-2"><Check size={16} className="text-cyan-300"/> Feito para pequenos negócios</span><span className="flex items-center gap-2"><Check size={16} className="text-cyan-300"/> Planos desde R$ 49,90</span></div>
        </div>
        <div className="relative">
          <div className="absolute -inset-5 rounded-[2.5rem] bg-cyan-500/10 blur-3xl"/>
          <div className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-[#111c2b] p-4 shadow-2xl">
            <div className="rounded-2xl bg-[#f4f7fb] p-5 text-slate-900 sm:p-7">
              <div className="flex items-center justify-between"><div className="h-2 w-20 rounded bg-slate-300"/><div className="h-7 w-20 rounded-full bg-emerald-100"/></div>
              <div className="mt-7 grid gap-4 sm:grid-cols-[1fr_.8fr] sm:items-center"><div><div className="mb-3 h-2 w-16 rounded bg-cyan-500/40"/><div className="h-5 w-full rounded bg-slate-800"/><div className="mt-2 h-5 w-4/5 rounded bg-slate-800"/><div className="mt-4 h-2 w-full rounded bg-slate-300"/><div className="mt-2 h-2 w-3/4 rounded bg-slate-300"/><div className="mt-5 h-9 w-28 rounded-lg bg-emerald-500"/></div><div className="flex aspect-square items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-100 to-blue-200"><Store size={58} className="text-blue-700/60"/></div></div>
              <div className="mt-7 flex items-center justify-between"><strong className="text-sm">Destaques do catálogo</strong><span className="text-xs text-slate-500">Ver todos →</span></div>
              <div className="mt-3 grid grid-cols-3 gap-3">{[1,2,3].map((item) => <div key={item} className="rounded-xl border border-slate-200 bg-white p-2"><div className="aspect-square rounded-lg bg-slate-100"/><div className="mt-2 h-2 w-4/5 rounded bg-slate-300"/><div className="mt-2 h-2 w-1/2 rounded bg-slate-200"/></div>)}</div>
            </div>
            <div className="flex items-center justify-between px-2 pt-4 text-xs text-slate-400"><span className="flex items-center gap-2"><Globe2 size={14}/> Modelo ilustrativo de site</span><span>Responsivo para celular</span></div>
          </div>
        </div>
      </section>

      <section className="border-y border-white/[.07] bg-[#0c1420]">
        <div className="mx-auto max-w-7xl px-5 py-12 lg:px-8">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.16em] text-cyan-300">Escolha seu plano</p><h2 className="mt-2 text-2xl font-semibold text-white sm:text-3xl">Comece do seu jeito</h2></div><p className="max-w-md text-sm leading-6 text-slate-400">Sem estrutura complicada. Escolha o limite que combina com o tamanho do seu catálogo.</p></div>
          <div className="grid gap-4 md:grid-cols-3">{plans.map((item) => <button key={item.id} type="button" onClick={() => setPlan(item.id)} className={`relative rounded-2xl border p-6 text-left transition ${plan === item.id ? 'border-cyan-300 bg-cyan-300/[.08] shadow-[0_0_0_1px_rgba(103,232,249,.15)]' : 'border-white/10 bg-[#111b29] hover:border-white/20'}`}>
            {item.featured && <span className="absolute -top-3 right-5 rounded-full bg-cyan-300 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-950">Mais escolhido</span>}
            <div className="flex items-center justify-between"><span className="font-semibold text-white">{item.name}</span><span className={`flex h-5 w-5 items-center justify-center rounded-full border ${plan === item.id ? 'border-cyan-300 bg-cyan-300 text-slate-950' : 'border-slate-600'}`}>{plan === item.id && <Check size={13}/>}</span></div>
            <div className="mt-5 flex items-end gap-1"><span className="text-sm text-slate-400">R$</span><strong className="text-4xl font-semibold tracking-tight text-white">{item.price}</strong><span className="pb-1 text-xs text-slate-400">/mês</span></div>
            <p className="mt-2 text-xs text-cyan-200">{item.limit}</p><ul className="mt-5 space-y-3">{item.features.map((feature) => <li key={feature} className="flex gap-2 text-sm text-slate-300"><Check size={15} className="mt-0.5 shrink-0 text-cyan-300"/>{feature}</li>)}</ul>
          </button>)}</div>
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-10 px-5 py-14 lg:grid-cols-[.7fr_1.3fr] lg:px-8 lg:py-20">
        <div><p className="text-xs font-semibold uppercase tracking-[.16em] text-cyan-300">Primeiros passos</p><h2 className="mt-3 text-3xl font-semibold text-white">Conte sobre sua empresa</h2><p className="mt-4 text-sm leading-7 text-slate-400">Com algumas informações, montamos a estrutura inicial da sua presença digital. Você poderá revisar o conteúdo antes de publicar.</p>
          <div className="mt-8 space-y-4">{['Dados do negócio','Identidade e contato','Resumo do catálogo'].map((label,i)=><div key={label} className={`flex items-center gap-3 text-sm ${step === i ? 'text-white' : 'text-slate-500'}`}><span className={`flex h-8 w-8 items-center justify-center rounded-full border ${step === i ? 'border-cyan-300 bg-cyan-300/10 text-cyan-200' : 'border-white/10'}`}>{i+1}</span>{label}</div>)}</div>
          <div className="mt-8 rounded-2xl border border-white/10 bg-[#101722] p-5"><div className="flex items-center gap-2 text-sm font-semibold text-white"><ShieldCheck size={17} className="text-cyan-300"/> Seus dados protegidos</div><p className="mt-2 text-xs leading-5 text-slate-400">Esta versão é uma prévia de interface. O cadastro ainda não envia dados nem cria uma conta real.</p></div>
        </div>
        <div className="rounded-3xl border border-white/10 bg-[#101722] p-5 shadow-xl sm:p-8">
          <div className="mb-7 flex items-center justify-between"><div><span className="text-xs text-slate-500">ETAPA {step+1} DE 3</span><h3 className="mt-1 text-xl font-semibold text-white">{['Sobre o negócio','Como seus clientes encontram você','O que você deseja apresentar'][step]}</h3></div><span className="text-sm font-semibold text-cyan-200">{Math.round(((step+1)/3)*100)}%</span></div>
          <div className="mb-7 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-cyan-300 transition-all" style={{width:`${((step+1)/3)*100}%`}}/></div>
          {step === 0 && <div className="grid gap-5 sm:grid-cols-2">
            <label className="sm:col-span-2"><span className={labelClass}>Nome da empresa *</span><input className={inputClass} value={form.businessName} onChange={e=>update('businessName',e.target.value)} placeholder="Ex.: Cymara Modas" required/></label>
            <label><span className={labelClass}>Ramo de atividade *</span><input className={inputClass} value={form.niche} onChange={e=>update('niche',e.target.value)} placeholder="Ex.: Loja de roupas" required/></label>
            <label><span className={labelClass}>Cidade *</span><input className={inputClass} value={form.city} onChange={e=>update('city',e.target.value)} placeholder="Sua cidade" required/></label>
            <label><span className={labelClass}>Estado</span><select className={inputClass} value={form.state} onChange={e=>update('state',e.target.value)}>{['PI','MA','CE','PE','BA','SP','RJ','MG','GO','DF','PA','TO'].map(s=><option key={s}>{s}</option>)}</select></label>
            <label><span className={labelClass}>Plano selecionado</span><div className="rounded-xl border border-cyan-300/20 bg-cyan-300/5 px-4 py-3 text-sm text-cyan-100">{selectedPlan.name} · R$ {selectedPlan.price}/mês</div></label>
          </div>}
          {step === 1 && <div className="grid gap-5 sm:grid-cols-2">
            <label><span className={labelClass}>WhatsApp comercial</span><input className={inputClass} value={form.whatsapp} onChange={e=>update('whatsapp',e.target.value)} placeholder="(86) 99999-9999"/></label>
            <label><span className={labelClass}>E-mail</span><input type="email" className={inputClass} value={form.email} onChange={e=>update('email',e.target.value)} placeholder="contato@empresa.com"/></label>
            <label><span className={labelClass}>Instagram (opcional)</span><input className={inputClass} value={form.instagram} onChange={e=>update('instagram',e.target.value)} placeholder="@suaempresa"/></label>
            <label><span className={labelClass}>Endereço (opcional)</span><input className={inputClass} value={form.address} onChange={e=>update('address',e.target.value)} placeholder="Rua, número, bairro"/></label>
            <label className="sm:col-span-2"><span className={labelClass}>Conte um pouco sobre a empresa</span><textarea className={inputClass} rows={4} value={form.description} onChange={e=>update('description',e.target.value)} placeholder="O que sua empresa oferece e o que a torna especial?"/></label>
          </div>}
          {step === 2 && <div className="space-y-5">
            <label className="block"><span className={labelClass}>Produtos ou serviços para destacar</span><textarea className={inputClass} rows={7} value={form.products} onChange={e=>update('products',e.target.value)} placeholder={'Exemplo:\nVestido floral — R$ 129,90\nConjunto casual — R$ 159,90\nConsultoria inicial — sob consulta'}/></label>
            <div className="flex items-start gap-3 rounded-xl border border-dashed border-white/15 bg-white/[.02] p-4"><ImagePlus size={20} className="mt-0.5 text-cyan-300"/><div><p className="text-sm font-medium text-white">Fotos e identidade visual</p><p className="mt-1 text-xs leading-5 text-slate-400">O envio de imagens será habilitado na próxima etapa do produto. Por enquanto, descreva os itens que deseja mostrar.</p></div></div>
            <div className="rounded-xl bg-cyan-300/5 p-4"><p className="text-sm font-semibold text-white">Resumo do projeto</p><p className="mt-2 text-xs leading-5 text-slate-300">{form.businessName || 'Sua empresa'} · {form.niche || 'Ramo de atividade'} · {form.city || 'Cidade'}/{form.state}</p><p className="mt-1 text-xs text-cyan-200">Plano {selectedPlan.name} · R$ {selectedPlan.price}/mês</p></div>
          </div>}
          {saved && <div role="status" className="mt-5 rounded-xl border border-amber-300/20 bg-amber-300/10 p-4 text-xs leading-5 text-amber-100">Prévia preenchida nesta sessão. Nenhum dado foi enviado ou salvo em uma conta. A integração de cadastro, autenticação e geração será conectada após a validação desta interface.</div>}
          <div className="mt-8 flex items-center justify-between gap-3"><button type="button" onClick={()=>{setStep(s=>Math.max(0,s-1));setSaved(false)}} disabled={step===0} className="flex items-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm text-slate-300 disabled:opacity-30"><ChevronLeft size={16}/> Voltar</button>
            {step < 2 ? <button type="button" disabled={!canContinue} onClick={()=>setStep(s=>Math.min(2,s+1))} className="flex items-center gap-2 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-40">Continuar <ChevronRight size={16}/></button> : <button type="button" onClick={()=>setSaved(true)} className="flex items-center gap-2 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-cyan-200">Conferir prévia <ArrowRight size={16}/></button>}
          </div>
        </div>
      </section>
      <footer className="border-t border-white/[.07] px-5 py-8 text-center text-xs text-slate-500">MeuNegócio Digital · Uma solução em desenvolvimento da 3I Soluções Tecnológicas.</footer>
    </>}
  </main>;
}
