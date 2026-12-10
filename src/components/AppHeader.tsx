import { useState, useRef, useEffect } from "react";
import { format, parse, isValid, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarIcon, Check, ChevronDown, Layers } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/hooks/useAuth";
import { usePortfolios } from "@/hooks/usePortfolios";
import { useLocation, useNavigate } from "react-router-dom";
import { useDataReferencia } from "@/contexts/DataReferenciaContext";
import { recalculateAllForDataReferencia } from "@/lib/syncEngine";
import { haVersaoNovaPublicada } from "@/lib/versaoDoApp";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";


export function AppHeader({ disableControls = false }: { disableControls?: boolean }) {
  const { dataReferencia, setDataReferencia, applyDataReferencia, setIsRecalculating, maxDate } = useDataReferencia();
  const [inputValue, setInputValue] = useState(format(dataReferencia, "dd/MM/yyyy"));
  const [calendarOpen, setCalendarOpen] = useState(false);
  // Staged date: what the user picked but hasn't applied yet
  const [stagedDate, setStagedDate] = useState<Date>(dataReferencia);
  const inputRef = useRef<HTMLInputElement>(null);
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { portfolios, ativo: portfolioAtivo, ativar: ativarPortfolio } = usePortfolios();

  // Só o módulo de Investimentos escolhe a data (Daniel, 21/09/2026). O Patrimônio Global e o
  // módulo Caixa seguem o mesmo calendário: sempre D0, a foto de hoje. Nas rotas deles a data volta
  // para hoje e os controles ficam travados. Tela nova de Caixa entra aqui pelo prefixo.
  const ROTAS_EM_D0 = ["/patrimonio-global", "/caixa", "/receitas-e-despesas"];
  const dataTravadaEmD0 = ROTAS_EM_D0.some(
    (r) => location.pathname === r || location.pathname.startsWith(`${r}/`),
  );

  const isStagedSameAsApplied = format(stagedDate, "yyyy-MM-dd") === format(dataReferencia, "yyyy-MM-dd");

  // O teto e D-1 dia util (ver DataReferenciaContext): digitar ou clicar em data posterior
  // cai no teto em vez de ser ignorado.
  const clampDate = (date: Date) => (date > maxDate ? maxDate : startOfDay(date));

  // O teto chega do banco depois do primeiro render (o calendario e assincrono). Quando ele
  // corrige a data de referencia, o campo e o staged precisam acompanhar, senao o header
  // mostra uma data e a tela calcula outra.
  useEffect(() => {
    setStagedDate(dataReferencia);
    setInputValue(format(dataReferencia, "dd/MM/yyyy"));
  }, [dataReferencia]);

  /** Aba com build antigo nao pode recalcular: ela reescreve a carteira inteira
   *  com regras velhas. Melhor recarregar do que corromper os dados. */
  const bloqueadoPorVersaoAntiga = async () => {
    if (!(await haVersaoNovaPublicada())) return false;
    toast.info("Ha uma versao mais nova do app. Recarregando antes de recalcular...");
    setTimeout(() => window.location.reload(), 1200);
    return true;
  };

  const handleApply = async () => {
    if (!user || isStagedSameAsApplied) return;
    await aplicarData(stagedDate);
  };

  /**
   * O caminho do botão Aplicar, para qualquer data. Existe separado porque o Patrimônio Global e
   * o Caixa precisam voltar para D0 sozinhos, e a volta tem de ser pelo MESMO caminho: a data de
   * referência não é só o que o campo mostra, ela recalcula todas as carteiras.
   */
  const aplicarData = async (alvo: Date) => {
    if (!user) return;
    if (await bloqueadoPorVersaoAntiga()) return;
    const clamped = clampDate(alvo);
    setDataReferencia(clamped);
    setStagedDate(clamped);
    setInputValue(format(clamped, "dd/MM/yyyy"));
    setIsRecalculating(true);
    try {
      await recalculateAllForDataReferencia(user.id, format(clamped, "yyyy-MM-dd"));
      applyDataReferencia();
      toast.success("Data de referência aplicada com sucesso");
    } catch (err) {
      console.error("Erro ao aplicar data de referência", err);
      toast.error("Erro ao aplicar data de referência");
    } finally {
      setIsRecalculating(false);
    }
  };

  // Entrou no Patrimônio Global ou no Caixa com outra data aplicada: volta para D0. Se já está em D0, só
  // descarta o que estivesse digitado e não aplicado, para o campo não mostrar outra data.
  useEffect(() => {
    if (!dataTravadaEmD0 || !user) return;
    const hoje = format(maxDate, "yyyy-MM-dd");
    if (format(dataReferencia, "yyyy-MM-dd") === hoje) {
      setStagedDate(maxDate);
      setInputValue(format(maxDate, "dd/MM/yyyy"));
      return;
    }
    toast.info("Fora do módulo de Investimentos a posição é sempre a de hoje: a data de referência voltou para D0.");
    void aplicarData(maxDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataTravadaEmD0, user, dataReferencia, maxDate]);

  const stageDate = (date: Date) => {
    const clamped = clampDate(date);
    setStagedDate(clamped);
    setInputValue(format(clamped, "dd/MM/yyyy"));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/\D/g, "").slice(0, 8);
    let formatted = raw;
    if (raw.length > 2 && raw.length <= 4) {
      formatted = `${raw.slice(0, 2)}/${raw.slice(2)}`;
    } else if (raw.length > 4) {
      formatted = `${raw.slice(0, 2)}/${raw.slice(2, 4)}/${raw.slice(4)}`;
    }
    setInputValue(formatted);
  };

  const commitInput = () => {
    const parsed = parse(inputValue, "dd/MM/yyyy", new Date());
    if (isValid(parsed)) {
      stageDate(parsed);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      inputRef.current?.blur();
      commitInput();
    }
  };

  const handleDateSelect = (d: Date | undefined) => {
    if (d) {
      stageDate(d);
    }
    setCalendarOpen(false);
  };

  // Recarrega na mesma tela, agora com os dados do outro portfolio.
  const trocarPortfolio = async (id: string) => {
    try {
      await ativarPortfolio(id, window.location.pathname);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível trocar de portfólio.");
    }
  };

  const handleLogout = async () => {
    await signOut();
    navigate("/auth");
  };


  return (
    <div className="relative">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4">
        <div className="flex items-center gap-4">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground outline-none" style={{ transition: "color 120ms linear" }}>
            <span className="truncate max-w-[220px]">{user?.email}</span>
            <ChevronDown size={14} strokeWidth={1.5} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[180px]">
            <DropdownMenuItem onClick={() => navigate("/usuario")} className="text-xs cursor-pointer">
              Informações Pessoais
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/usuario#senha")} className="text-xs cursor-pointer">
              Alterar senha
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleLogout} className="text-xs cursor-pointer text-destructive">
              Sair
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Portfolio em uso: todas as telas mostram so ele. */}
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground hover:border-primary outline-none"
            style={{ transition: "border-color 120ms linear" }}
            title="Portfólio em uso"
          >
            <Layers size={14} strokeWidth={1.5} className="text-muted-foreground" />
            <span className="truncate max-w-[200px]">{portfolioAtivo?.nome ?? "Portfólio"}</span>
            <ChevronDown size={14} strokeWidth={1.5} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[220px]">
            <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">Portfólio em uso</DropdownMenuLabel>
            {portfolios.map((p) => (
              <DropdownMenuItem
                key={p.id}
                onClick={() => { if (!p.ativo) void trocarPortfolio(p.id); }}
                className="text-xs cursor-pointer gap-2"
              >
                <Check size={14} strokeWidth={1.5} className={p.ativo ? "opacity-100" : "opacity-0"} />
                <span className="truncate">{p.nome}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate("/portfolios")} className="text-xs cursor-pointer">
              Gerenciar portfólios
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        </div>

        <div className={`flex items-center gap-4${disableControls ? " pointer-events-none opacity-40" : ""}`}>
          <div
            className="flex items-center gap-2 text-xs"
            title={dataTravadaEmD0 ? "Só o módulo de Investimentos muda a data: aqui a posição é sempre a de hoje" : undefined}
          >
            <span className="text-muted-foreground">Posição em:</span>
            <div className="flex items-center gap-1 rounded-md border border-border px-2 py-1 bg-background">
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={handleInputChange}
                onBlur={commitInput}
                onKeyDown={handleKeyDown}
                disabled={dataTravadaEmD0}
                className="w-[80px] bg-transparent text-foreground text-xs outline-none disabled:cursor-not-allowed disabled:opacity-60"
                placeholder="dd/mm/aaaa"
              />
              <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                <PopoverTrigger asChild>
                  <button
                    className="text-muted-foreground hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted-foreground"
                    style={{ transition: "color 120ms linear" }}
                    aria-label="Abrir calendário"
                    disabled={dataTravadaEmD0}
                  >
                    <CalendarIcon size={14} strokeWidth={1.5} />
                  </button>
                </PopoverTrigger>
                {/* Ancorado no botao, e nao numa faixa abaixo do header: antes o calendario
                    ocupava a largura da tela e empurrava a pagina inteira para baixo. */}
                <PopoverContent align="end" className="w-auto p-0">
                  <Calendar
                    mode="single"
                    selected={dataReferencia}
                    onSelect={handleDateSelect}
                    locale={ptBR}
                    disabled={{ after: maxDate }}
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
            </div>
            <button
              onClick={handleApply}
              disabled={isStagedSameAsApplied || dataTravadaEmD0}
              className="rounded-md border border-primary px-3 py-1 text-xs font-medium text-primary hover:bg-primary hover:text-primary-foreground bg-background disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ transition: "all 120ms linear" }}
              title="Aplicar data de referência"
            >
              Aplicar
            </button>
          </div>
        </div>
      </header>
    </div>
  );
}
