import type {
  BrandCatalogOffering,
  DemoStylePreset,
  TemplateNicheBlueprint,
} from '../types/domain.ts';

export interface NicheRichPreset {
  style_preset: DemoStylePreset;
  sections: string[];
  offerings: BrandCatalogOffering[];
  blueprint: TemplateNicheBlueprint;
}

function normalizeNicheKey(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export const NICHE_RICH_PRESETS: Record<string, NicheRichPreset> = {
  pizzaria: {
    style_preset: 'gastronomy_dark',
    sections: [
      'Página Início — Hero forno a lenha e destaques da casa',
      'Página Cardápio — Tradicionais, Especiais, Doces e Bebidas',
      'Página Montar Pizza — Seletor de tamanho, borda, meio-a-meio e entrega',
      'Página Sobre & Dúvidas — Área de entrega, horários e FAQ',
      'Portal de Validação — Aprovação ou solicitação de ajustes',
    ],
    offerings: [
      { name: 'Margherita Napoletana', category: 'Tradicionais', badge: 'Mais pedida', description: 'Molho de tomate pelati, muçarela fresca, manjericão e azeite extravirgem.', priceLabel: 'A confirmar' },
      { name: 'Calabresa Artesanal', category: 'Tradicionais', description: 'Calabresa fatiada na hora, cebola roxa marinada e orégano selecionado.', priceLabel: 'A confirmar' },
      { name: 'Quatro Queijos & Mel', category: 'Especiais', badge: 'Chef', description: 'Gorgonzola, provolone, parmesão e muçarela finalizados no forno.', priceLabel: 'A confirmar' },
      { name: 'Parma com Rúcula', category: 'Especiais', description: 'Presunto cru fatiado após o forno com lâminas de parmesão.', priceLabel: 'A confirmar' },
      { name: 'Chocolate com Morango', category: 'Doces', description: 'Ganache cremosa de chocolate meio amargo e morangos frescos.', priceLabel: 'A confirmar' },
      { name: 'Combo Família (2 Grandes + Refri)', category: 'Combos', badge: 'Economia', description: 'Ideal para reunir a família com opção de 2 sabores por pizza.', priceLabel: 'A confirmar' },
    ],
    blueprint: {
      interactive_kind: 'food_builder',
      catalog_nav_label: 'Cardápio',
      interactive_nav_label: 'Montar Pizza',
      interactive_title: 'Monte sua pizza ou pedido completo',
      interactive_subtitle: 'Escolha tamanho, combinação de sabores, tipo de borda e modalidade de entrega para enviar tudo organizado no WhatsApp.',
      highlights: [
        { title: 'Fermentação Longa', detail: 'Massa leve de 48h com borda aerada e crocante.' },
        { title: 'Meio a Meio Fácil', detail: 'Combine dois sabores preferidos na mesma pizza.' },
        { title: 'Retirada ou Delivery', detail: 'Embalagem térmica para chegar quente na sua mesa.' },
        { title: 'Pedido Sem Taxas', detail: 'Atendimento direto no WhatsApp sem intermediários.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha tamanho e sabores', desc: 'Navegue pelas categorias Tradicionais, Especiais ou Doces.' },
        { step: '02', title: 'Personalize borda e extras', desc: 'Adicione borda recheada ou bebidas no montador interativo.' },
        { step: '03', title: 'Confirme no WhatsApp', desc: 'Seu pedido chega formatado e pronto para o preparo na hora.' },
      ],
      faqs: [
        { q: 'Quais formas de pagamento são aceitas?', a: 'Pix, cartão de crédito/débito na entrega ou retirada no balcão (confirmar bandeiras com a casa).' },
        { q: 'Qual o tempo médio de entrega?', a: 'Em média de 35 a 50 minutos conforme bairro e movimento da noite.' },
        { q: 'É possível pedir pizza meio a meio?', a: 'Sim! Nos tamanhos Grande e Família você pode combinar dois sabores sem complicação.' },
      ],
      builder_config: {
        primary_step_label: 'Tamanho da pizza',
        primary_options: [
          { id: 'broto', label: 'Broto (4 fatias)', meta: 'Individual' },
          { id: 'media', label: 'Média (6 fatias)', meta: 'Até 2 sabores' },
          { id: 'grande', label: 'Grande (8 fatias)', meta: 'Mais pedida' },
          { id: 'familia', label: 'Família (12 fatias)', meta: 'Para compartilhar' },
        ],
        secondary_step_label: 'Borda e acompanhamentos',
        secondary_options: ['Borda Tradicional', 'Borda Catupiry', 'Borda Cheddar', 'Refrigerante 2L', 'Sem cebola', 'Massa bem assada'],
        slots_or_modes: ['Delivery no endereço', 'Retirar no balcão', 'Consumir no salão'],
        extra_field_label: 'Sabores desejados / Bairro para entrega',
        extra_field_placeholder: 'Ex.: 1/2 Margherita, 1/2 Calabresa · Bairro Centro',
        cta_submit_label: 'Enviar pedido de pizza no WhatsApp',
      },
    },
  },

  hamburgueria: {
    style_preset: 'gastronomy_dark',
    sections: [
      'Página Início — Smash burgers artesanais e combos em destaque',
      'Página Cardápio — Burgers, Combos, Porções e Bebidas',
      'Página Montar Combo — Ponto da carne, adicionais e entrega',
      'Página Sobre & Dúvidas — Horários de funcionamento e FAQ',
      'Portal de Validação — Aprovação ou revisão de preços/fotos',
    ],
    offerings: [
      { name: 'Duplo Cheddar Melt', category: 'Smashes', badge: 'Campeão', description: 'Dois blends 90g na chapa, cheddar cremoso e cebola caramelizada no brioche.', priceLabel: 'A confirmar' },
      { name: 'Clássico Salada da Casa', category: 'Smashes', description: 'Carne suculenta, queijo prato, alface americana, tomate e maionese verde.', priceLabel: 'A confirmar' },
      { name: 'Bacon Defumado Crispy', category: 'Artesanais', badge: 'Especial', description: 'Hambúrguer 160g, tiras crocantes de bacon e molho barbecue artesanal.', priceLabel: 'A confirmar' },
      { name: 'Combo Individual Completo', category: 'Combos', description: 'Burger à escolha + batata rústica média + refrigerante lata.', priceLabel: 'A confirmar' },
      { name: 'Porção de Batata com Páprica', category: 'Porções', description: 'Batatas crocantes temperadas com ervas e molho da casa à parte.', priceLabel: 'A confirmar' },
      { name: 'Milkshake Baunilha & Caramelo', category: 'Bebidas', description: 'Batido na hora com sorvete artesanal cremoso.', priceLabel: 'A confirmar' },
    ],
    blueprint: {
      interactive_kind: 'food_builder',
      catalog_nav_label: 'Cardápio',
      interactive_nav_label: 'Montar Combo',
      interactive_title: 'Personalize seu burger e combo',
      interactive_subtitle: 'Defina o ponto da carne, adicionais crocantes, acompanhamento e receba ou retire quentinho.',
      highlights: [
        { title: 'Blend Fresco Diário', detail: 'Carne selecionada moída no dia para máxima suculência.' },
        { title: 'Pão Brioche Selado', detail: 'Tostado na manteiga para segurar molhos sem desmontar.' },
        { title: 'Adicionais sob Medida', detail: 'Monte com bacon extra, queijo duplo ou opção vegetariana.' },
        { title: 'Combo sem Taxa de App', detail: 'Peça direto pelo WhatsApp com atendimento rápido.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha o burger ou combo', desc: 'Selecione os lanches e porções na aba Cardápio.' },
        { step: '02', title: 'Ajuste ponto e extras', desc: 'Personalize sem salada, bacon extra ou molho da casa.' },
        { step: '03', title: 'Feche em segundos', desc: 'Envie o resumo pronto direto para o WhatsApp da cozinha.' },
      ],
      faqs: [
        { q: 'Posso escolher o ponto do hambúrguer artesanal?', a: 'Sim! No montador você escolhe entre Ao Ponto, Mal Passado ou Bem Passado (Smashes vão no ponto crocante tradicional).' },
        { q: 'Vocês têm opção de maionese da casa extra?', a: 'Sim, pode incluir potes adicionais de maionese temperada ou barbecue direto no pedido.' },
        { q: 'Qual o horário de atendimento para delivery?', a: 'Confirme os dias e horários oficiais exibidos na aba Sobre & Dúvidas.' },
      ],
      builder_config: {
        primary_step_label: 'Formato do pedido',
        primary_options: [
          { id: 'smash', label: 'Burger Individual', meta: 'Pão brioche' },
          { id: 'combo', label: 'Combo Burger + Batata + Refri', meta: 'Mais vantajoso' },
          { id: 'duplo_casal', label: 'Combo Casal (2 Burgers + Porção)', meta: 'Compartilhar' },
        ],
        secondary_step_label: 'Ponto e adicionais',
        secondary_options: ['Carne ao ponto', 'Bem passada', 'Bacon crocante extra', 'Cheddar extra', 'Batata rústica', 'Maionese artesanal'],
        slots_or_modes: ['Delivery', 'Retirar na loja', 'Comer no local'],
        extra_field_label: 'Lanches escolhidos / Endereço ou retirada',
        extra_field_placeholder: 'Ex.: 1 Duplo Cheddar + 1 Bacon Crispy · Rua das Flores, 120',
        cta_submit_label: 'Enviar combo no WhatsApp',
      },
    },
  },

  restaurante: {
    style_preset: 'editorial_luxury',
    sections: [
      'Página Início — Experiência gastronômica e pratos da estação',
      'Página Menu — Entradas, Pratos Principais, Executivos e Sobremesas',
      'Página Reservas — Agendamento de mesas para almoço, jantar e eventos',
      'Página Sobre & Dúvidas — Ambiente, estacionamento, horários e FAQ',
      'Portal de Validação — Aprovação ou revisão pelo proprietário',
    ],
    offerings: [
      { name: 'Menu Executivo do Dia', category: 'Almoço', badge: 'Seg a Sex', description: 'Entrada leve, prato principal fresco do dia e sobremesa artesanal.', priceLabel: 'A confirmar' },
      { name: 'Filé ao Molho de Vinho & Purê', category: 'Principais', badge: 'Sugestão', description: 'Medalhão grelhado no ponto com purê cremoso e legumes salteados.', priceLabel: 'A confirmar' },
      { name: 'Risoto de Cogumelos Frescos', category: 'Principais', description: 'Arroz arbório cremoso finalizado com parmesão envelhecido.', priceLabel: 'A confirmar' },
      { name: 'Salmão Grelhado com Ervas', category: 'Pescados', description: 'Acompanha arroz de amêndoas e toque cítrico de limão siciliano.', priceLabel: 'A confirmar' },
      { name: 'Tábua de Entradas para Compartilhar', category: 'Entradas', description: 'Seleção de antepastos, pães artesanais e queijos regionais.', priceLabel: 'A confirmar' },
      { name: 'Menu para Eventos e Confraternizações', category: 'Eventos', description: 'Cardápio fechado personalizado para grupos e celebrações.', priceLabel: 'Sob consulta' },
    ],
    blueprint: {
      interactive_kind: 'reservation',
      catalog_nav_label: 'Menu',
      interactive_nav_label: 'Reservas',
      interactive_title: 'Reserve sua mesa ou evento com antecedência',
      interactive_subtitle: 'Informe data, turno, quantidade de lugares e preferência de ambiente para receber confirmação imediata pelo WhatsApp.',
      highlights: [
        { title: 'Cozinha Autoral', detail: 'Ingredientes frescos selecionados diariamente.' },
        { title: 'Reserva sem Burocracia', detail: 'Garanta sua mesa para almoço ou jantar em 1 clique.' },
        { title: 'Espaço para Grupos', detail: 'Mesas configuráveis para aniversários e empresas.' },
        { title: 'Delivery & Retirada', detail: 'Pratos bem acondicionados também para levar.' },
      ],
      process_steps: [
        { step: '01', title: 'Consulte o menu', desc: 'Explore entradas, pratos executivos e opções à la carte.' },
        { step: '02', title: 'Escolha data e ambiente', desc: 'Selecione salão climatizado, varanda ou espaço reservado.' },
        { step: '03', title: 'Confirme no WhatsApp', desc: 'A recepção recebe os detalhes da mesa instantaneamente.' },
      ],
      faqs: [
        { q: 'O restaurante aceita reservas para aniversários?', a: 'Sim! Aceitamos reservas individuais e para grupos mediante confirmação de horário.' },
        { q: 'Há opções vegetarianas ou sem glúten no cardápio?', a: 'Sim, sinalize restrições alimentares no momento da reserva ou pedido.' },
        { q: 'Tem estacionamento ou manobrista próximo?', a: 'Consulte detalhes de acesso e localização na seção Sobre.' },
      ],
      builder_config: {
        primary_step_label: 'Ocasião e ambiente',
        primary_options: [
          { id: 'salao', label: 'Salão Principal', meta: 'Climatizado' },
          { id: 'varanda', label: 'Varanda / Área Externa', meta: 'Ao ar livre' },
          { id: 'grupo', label: 'Evento / Grupo (8+ pessoas)', meta: 'Mesa especial' },
        ],
        secondary_step_label: 'Preferências da mesa',
        secondary_options: ['Almoço Executivo', 'Jantar', 'Aniversário', 'Cadeirinha infantil', 'Restrição alimentar', 'Cardápio fechado'],
        slots_or_modes: ['12:00 (Almoço)', '13:30 (Almoço)', '19:30 (Jantar)', '20:30 (Jantar)', '21:30 (Jantar)'],
        extra_field_label: 'Data desejada e quantidade de pessoas',
        extra_field_placeholder: 'Ex.: Sábado 15/05 · 4 pessoas · Nome: Ana Paula',
        cta_submit_label: 'Solicitar reserva de mesa no WhatsApp',
      },
    },
  },

  churrascaria: {
    style_preset: 'gastronomy_dark',
    sections: [
      'Página Início — Brasa acesa, cortes nobres e experiência completa',
      'Página Cortes & Buffet — Picanha, Costela, Acompanhamentos e Sobremesas',
      'Página Reservas & Grupos — Planejador de rodízio e confraternizações',
      'Página Sobre & Dúvidas — Horários, estrutura e perguntas frequentes',
      'Portal de Validação — Aprovação da prévia pelo responsável',
    ],
    offerings: [
      { name: 'Rodízio Completo na Brasa', category: 'Rodízio', badge: 'Principal', description: 'Cortes nobres servidos na mesa + buffet completo de saladas e pratos quentes.', priceLabel: 'Consultar' },
      { name: 'Picanha Nobre & Ancho', category: 'Cortes', badge: 'Destaque', description: 'Preparo lento na brasa mantendo maciez e ponto escolhido pelo cliente.', priceLabel: 'Consultar' },
      { name: 'Costela Fogo de Chão', category: 'Cortes', description: 'Assada por horas para desfiar na colher com tempero rústico tradicional.', priceLabel: 'Consultar' },
      { name: 'Buffet Quente & Saladas', category: 'Acompanhamentos', description: 'Arroz carreteiro, farofa crocante, maionese artesanal e grelhados.', priceLabel: 'Incluso no rodízio' },
      { name: 'Prato Executivo na Brasa', category: 'Almoço', description: 'Opção individual rápida durante a semana com corte à escolha.', priceLabel: 'Consultar' },
      { name: 'Marmita / Porção para Viagem', category: 'Para Levar', description: 'Cortes fatiados por peso acompanhados de farofa e vinagrete.', priceLabel: 'Consultar' },
    ],
    blueprint: {
      interactive_kind: 'reservation',
      catalog_nav_label: 'Cortes',
      interactive_nav_label: 'Reservas',
      interactive_title: 'Agende mesa para rodízio ou evento em grupo',
      interactive_subtitle: 'Organize almoços de domingo, aniversários e confraternizações de empresa com reserva rápida.',
      highlights: [
        { title: 'Cortes Selecionados', detail: 'Variedade de carnes bovinas, suínas e cordeiro na brasa.' },
        { title: 'Buffet Completo', detail: 'Saladas frescas, queijos e guarnições quentes o tempo todo.' },
        { title: 'Salão para Grupos', detail: 'Mesas amplas para famílias e eventos corporativos.' },
        { title: 'Carnes para Levar', detail: 'Encomende cortes por quilo para o churrasco em casa.' },
      ],
      process_steps: [
        { step: '01', title: 'Confira os cortes', desc: 'Veja todas as opções de rodízio, executivo e acompanhamentos.' },
        { step: '02', title: 'Informe adultos e crianças', desc: 'Escolha data, turno e se haverá comemoração especial.' },
        { step: '03', title: 'Garanta sua mesa', desc: 'Receba a confirmação direta da recepção pelo WhatsApp.' },
      ],
      faqs: [
        { q: 'Crianças pagam valor reduzido no rodízio?', a: 'Consulte a faixa etária de isenção e desconto diretamente ao enviar sua reserva.' },
        { q: 'Vocês vendem carne assada por quilo para levar?', a: 'Sim! É possível encomendar cortes assados na hora para retirada.' },
        { q: 'Atendem reservas para mais de 15 pessoas?', a: 'Sim, basta selecionar a opção de grupo no agendador para separarmos o salão.' },
      ],
      builder_config: {
        primary_step_label: 'Modalidade',
        primary_options: [
          { id: 'rodizio', label: 'Rodízio Completo', meta: 'Carnes + Buffet' },
          { id: 'alacarte', label: 'Cortes À La Carte / Por Peso', meta: 'Sob demanda' },
          { id: 'confraternizacao', label: 'Reserva de Grupo / Empresa', meta: '10+ lugares' },
        ],
        secondary_step_label: 'Detalhes da reserva',
        secondary_options: ['Almoço de Domingo', 'Almoço Executivo', 'Jantar', 'Aniversário', 'Área reservada', 'Corte para viagem'],
        slots_or_modes: ['11:45', '13:00', '19:00', '20:30'],
        extra_field_label: 'Data, número de adultos e crianças',
        extra_field_placeholder: 'Ex.: Domingo · 6 adultos e 2 crianças · Nome: Carlos',
        cta_submit_label: 'Confirmar reserva na churrascaria',
      },
    },
  },

  lanchonete: {
    style_preset: 'modern_catalog',
    sections: [
      'Página Início — Lanches frescos, sucos naturais e agilidade no balcão',
      'Página Cardápio — Lanches, Salgados, Sucos e Combos',
      'Página Pedir Agora — Montador expresso para entrega ou retirada',
      'Página Sobre & Dúvidas — Endereço, horários e formas de pagamento',
      'Portal de Validação — Aprovação da prévia',
    ],
    offerings: [
      { name: 'X-Tudo da Casa', category: 'Lanches', badge: 'Campeão', description: 'Pão prensado, carne, ovo, bacon, queijo, presunto e salada fresca.', priceLabel: 'A confirmar' },
      { name: 'Misto & Bauru Especial', category: 'Lanches', description: 'Feito na chapa quente com queijo derretido e pão crocante.', priceLabel: 'A confirmar' },
      { name: 'Pastelão / Coxinha Artesanal', category: 'Salgados', description: 'Massa leve frita ou assada na hora com recheio generoso.', priceLabel: 'A confirmar' },
      { name: 'Suco Natural 500ml', category: 'Bebidas', badge: 'Natural', description: 'Laranja, abacaxi com hortelã, maracujá ou morango batidos na hora.', priceLabel: 'A confirmar' },
      { name: 'Vitamina Energética', category: 'Bebidas', description: 'Banana, aveia e leite bem gelados.', priceLabel: 'A confirmar' },
      { name: 'Combo Lanche + Suco', category: 'Combos', description: 'Combinação prática e econômica para o intervalo ou fim de tarde.', priceLabel: 'A confirmar' },
    ],
    blueprint: {
      interactive_kind: 'food_builder',
      catalog_nav_label: 'Cardápio',
      interactive_nav_label: 'Pedir Agora',
      interactive_title: 'Monte seu pedido rápido sem esperar fila',
      interactive_subtitle: 'Selecione lanches, salgados e sucos naturais e envie direto para o balcão preparar.',
      highlights: [
        { title: 'Preparo na Hora', detail: 'Chapa quente e salgados sempre crocantes.' },
        { title: 'Sucos da Fruta', detail: 'Opções naturais sem conservantes batidas no pedido.' },
        { title: 'Retirada Expressa', detail: 'Peça pelo celular e passe apenas para retirar.' },
        { title: 'Entrega Local', detail: 'Rapidez para residências e comércios próximos.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha lanches e bebidas', desc: 'Monte sua seleção no cardápio leve para celular.' },
        { step: '02', title: 'Defina retirada ou entrega', desc: 'Avise se prefere cortar ao meio ou tirar ingredientes.' },
        { step: '03', title: 'Receba sem demora', desc: 'Pedido cai direto no WhatsApp do atendimento.' },
      ],
      faqs: [
        { q: 'Posso pedir para retirar no balcão já pronto?', a: 'Sim! É a forma mais rápida para quem está no intervalo do trabalho.' },
        { q: 'Os sucos podem ir sem açúcar ou com adoçante?', a: 'Claro, basta marcar a opção no montador ou informar na observação.' },
        { q: 'Vocês aceitam Pix e vale-refeição?', a: 'Confirmar cartões e benefícios aceitos diretamente com o balcão.' },
      ],
      builder_config: {
        primary_step_label: 'Tipo de pedido',
        primary_options: [
          { id: 'lanche', label: 'Lanche na Chapa', meta: 'Individual' },
          { id: 'combo', label: 'Combo Lanche + Suco / Refri', meta: 'Completo' },
          { id: 'salgados', label: 'Kit Salgados (Trabalho / Casa)', meta: 'Múltiplos itens' },
        ],
        secondary_step_label: 'Ajustes rápidos',
        secondary_options: ['Cortar ao meio', 'Sem cebola', 'Sem tomate', 'Suco sem açúcar', 'Molho extra', 'Guardanapos extras'],
        slots_or_modes: ['Retirar no balcão', 'Entrega no bairro', 'Comer no local'],
        extra_field_label: 'Itens desejados e endereço (se entrega)',
        extra_field_placeholder: 'Ex.: 2 X-Tudo + 2 Sucos de Laranja · Retirada em 15 min',
        cta_submit_label: 'Enviar pedido expresso no WhatsApp',
      },
    },
  },

  cafeteria: {
    style_preset: 'editorial_luxury',
    sections: [
      'Página Início — Cafés especiais, torra fresca e confeitaria artesanal',
      'Página Cardápio — Cafés Quentes, Gelados, Salgados e Doces',
      'Página Encomendas — Bolos inteiros, cestas e Coffee Break corporativo',
      'Página Sobre & Dúvidas — Espaço com Wi-Fi, localização e FAQ',
      'Portal de Validação — Aprovação ou revisão visual',
    ],
    offerings: [
      { name: 'Espresso & Cappuccino Italiano', category: 'Cafés Quentes', badge: 'Torra Fresca', description: 'Grãos 100% arábica com crema aveludada e chocolate opcional.', priceLabel: 'A confirmar' },
      { name: 'Café Coado V60 / Prensa', category: 'Filtrados', description: 'Extração limpa ressaltando notas frutadas e doçura natural.', priceLabel: 'A confirmar' },
      { name: 'Iced Caramel Latte', category: 'Gelados', badge: 'Verão', description: 'Dose dupla de espresso, leite gelado e caramelo artesanal.', priceLabel: 'A confirmar' },
      { name: 'Croissant de Manteiga & Pão de Queijo', category: 'Salgados', description: 'Assados em pequenas fornadas ao longo da manhã e tarde.', priceLabel: 'A confirmar' },
      { name: 'Fatia de Bolo Caseiro & Torta', category: 'Confeitaria', description: 'Sabores diários de cenoura, limão siciliano e pistache.', priceLabel: 'A confirmar' },
      { name: 'Kit Coffee Break & Cesta Presente', category: 'Encomendas', description: 'Caixas personalizadas para reuniões, eventos e datas especiais.', priceLabel: 'Sob consulta' },
    ],
    blueprint: {
      interactive_kind: 'food_builder',
      catalog_nav_label: 'Cardápio',
      interactive_nav_label: 'Encomendas',
      interactive_title: 'Encomende bolos, cestas ou Coffee Break',
      interactive_subtitle: 'Monte sua encomenda para reuniões, presentes ou retirada rápida do seu café favorito.',
      highlights: [
        { title: 'Grãos Selecionados', detail: 'Cafés especiais moídos na hora para cada preparo.' },
        { title: 'Fornadas Frescas', detail: 'Pães de queijo, croissants e bolos saindo do forno.' },
        { title: 'Ambiente Produtivo', detail: 'Mesas confortáveis e Wi-Fi para trabalhar ou conversar.' },
        { title: 'Coffee Break Sob Medida', detail: 'Soluções para empresas e eventos locais.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha bebidas ou kits', desc: 'Explore filtrados, cafés gelados e doces artesanais.' },
        { step: '02', title: 'Defina data e formato', desc: 'Para consumo agora, cesta presente ou evento corporativo.' },
        { step: '03', title: 'Fale com a cafeteria', desc: 'Receba confirmação de disponibilidade direto no WhatsApp.' },
      ],
      faqs: [
        { q: 'Vocês têm opções de leite vegetal para as bebidas?', a: 'Informe sua preferência (aveia, amêndoas ou sem lactose) no pedido.' },
        { q: 'Com quanto tempo de antecedência devo encomendar Coffee Break?', a: 'Recomendamos ao menos 24 horas para garantir fornada completa para seu grupo.' },
        { q: 'É possível reservar mesa para trabalhar ou reunir?', a: 'Sim! Verifique os horários e estrutura na seção Sobre.' },
      ],
      builder_config: {
        primary_step_label: 'O que você deseja montar?',
        primary_options: [
          { id: 'retirada_cafe', label: 'Café + Acompanhamento (Retirada)', meta: 'Dia a dia' },
          { id: 'cesta', label: 'Cesta Presente / Café da Manhã', meta: 'Sob encomenda' },
          { id: 'coffee_break', label: 'Coffee Break Empresarial', meta: 'Para grupos' },
        ],
        secondary_step_label: 'Itens para incluir',
        secondary_options: ['Café Especial', 'Leite Vegetal', 'Croissants', 'Pães de Queijo', 'Bolo Caseiro Inteiro', 'Cartão com dedicatória'],
        slots_or_modes: ['Retirar na loja', 'Entrega agendada'],
        extra_field_label: 'Data / Quantidade de pessoas ou detalhes',
        extra_field_placeholder: 'Ex.: Sexta às 09h · Coffee Break para 12 pessoas',
        cta_submit_label: 'Enviar solicitação à cafeteria',
      },
    },
  },

  acaiteria: {
    style_preset: 'modern_catalog',
    sections: [
      'Página Início — Açaí puro, cremoso e montado na hora',
      'Página Cardápio — Copos, Tigelas, Cremes e Bebidas',
      'Página Montar Açaí — Seletor interativo de tamanho, base, frutas e caldas',
      'Página Sobre & Dúvidas — Entrega rápida, horários e FAQ',
      'Portal de Validação — Aprovação ou ajustes',
    ],
    offerings: [
      { name: 'Copo Tradicional Montado', category: 'Copos', badge: 'Mais pedido', description: 'Açaí cremoso batido na hora com até 4 acompanhamentos à sua escolha.', priceLabel: 'A confirmar' },
      { name: 'Tigela Fitness Zero Açúcar', category: 'Tigelas', description: 'Base pura adoçada naturalmente, banana, morango, chia e granola.', priceLabel: 'A confirmar' },
      { name: 'Barca / Combo para Compartilhar', category: 'Combos', badge: 'Família', description: 'Porção generosa acompanhada de frutas frescas e coberturas separadas.', priceLabel: 'A confirmar' },
      { name: 'Açaí com Cupuaçu & Ninho', category: 'Especiais', description: 'Camadas alternadas com creme de cupuaçu e leite em pó.', priceLabel: 'A confirmar' },
      { name: 'Creme de Morango ou Maracujá', category: 'Cremes', description: 'Combinação leve para variar com o açaí tradicional.', priceLabel: 'A confirmar' },
      { name: 'Pote 1 Litro para Casa', category: 'Para Casa', description: 'Ideal para manter no freezer e montar sempre que bater vontade.', priceLabel: 'A confirmar' },
    ],
    blueprint: {
      interactive_kind: 'food_builder',
      catalog_nav_label: 'Cardápio',
      interactive_nav_label: 'Montar Açaí',
      interactive_title: 'Monte seu copo ou tigela do seu jeito',
      interactive_subtitle: 'Selecione o tamanho, escolha a base e marque suas frutas, crocantes e caldas preferidas.',
      highlights: [
        { title: 'Textura Ultra Cremosa', detail: 'Sem cristais de gelo e preparado com polpa selecionada.' },
        { title: 'Frutas Cortadas na Hora', detail: 'Morango, banana, kiwi e manga sempre frescos.' },
        { title: 'Embalagem Antivazamento', detail: 'Adicionais crocantes enviados em potinhos separados.' },
        { title: 'Opção Zero Açúcar', detail: 'Perfeita para pré ou pós-treino sem perder o sabor.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha o tamanho e base', desc: 'De 300ml a 1 Litro, com açaí tradicional, zero ou cupuaçu.' },
        { step: '02', title: 'Marque os acompanhamentos', desc: 'Combine frutas, granola, leite em pó, paçoca e caldas.' },
        { step: '03', title: 'Receba geladinho', desc: 'Envie sua receita exata para o WhatsApp em um toque.' },
      ],
      faqs: [
        { q: 'Os adicionais crocantes vão separados na entrega?', a: 'Sim! Enviamos granola e farofas protegidos para não murcharem até você.' },
        { q: 'Tem opção sem lactose ou sem adição de açúcar?', a: 'Sim, basta selecionar a base Zero / Pura no montador.' },
        { q: 'Qual o pedido mínimo para entrega?', a: 'Confirme as taxas por bairro diretamente no atendimento pelo WhatsApp.' },
      ],
      builder_config: {
        primary_step_label: 'Tamanho do copo / tigela',
        primary_options: [
          { id: '300ml', label: '300 ml', meta: 'Leve' },
          { id: '500ml', label: '500 ml', meta: 'Mais pedido' },
          { id: '700ml', label: '700 ml', meta: 'Caprichado' },
          { id: '1l', label: 'Pote 1 Litro', meta: 'Para dividir' },
        ],
        secondary_step_label: 'Base, frutas e complementos',
        secondary_options: ['Base Tradicional', 'Base Zero Açúcar', 'Cupuaçu', 'Banana', 'Morango', 'Granola', 'Leite em pó', 'Paçoca', 'Leite condensado'],
        slots_or_modes: ['Delivery', 'Retirar na loja', 'Comer no local'],
        extra_field_label: 'Bairro / Troca ou observação',
        extra_field_placeholder: 'Ex.: Calda de chocolate separado · Bairro Jardins',
        cta_submit_label: 'Enviar meu açaí montado no WhatsApp',
      },
    },
  },

  sorveteria: {
    style_preset: 'clean_boutique',
    sections: [
      'Página Início — Gelatos e sorvetes artesanais em pequenos lotes',
      'Página Sabores — Frutas, Cremes, Especiais e Sem Açúcar',
      'Página Montar Pote — Escolha tamanho da caixa e sabores da vitrine',
      'Página Sobre & Dúvidas — Conservação, endereço e horários',
      'Portal de Validação — Aprovação ou ajustes',
    ],
    offerings: [
      { name: 'Pistache & Chocolate Belga', category: 'Especiais', badge: 'Sucesso', description: 'Base cremosa de pistache torrado com lascas de chocolate meio amargo.', priceLabel: 'A confirmar' },
      { name: 'Ninho com Creme de Avelã', category: 'Cremes', description: 'Combinação equilibrada entre leite cremoso e creme de avelã.', priceLabel: 'A confirmar' },
      { name: 'Sorbet de Morango & Limão', category: 'Frutas (Zero Leite)', description: 'Leve, refrescante e produzido com fruta de verdade à base de água.', priceLabel: 'A confirmar' },
      { name: 'Pote Térmico 500ml', category: 'Para Levar', description: 'Escolha até 2 sabores da vitrine para aproveitar em casa.', priceLabel: 'A confirmar' },
      { name: 'Caixa Família 1 Litro', category: 'Para Levar', badge: 'Econômica', description: 'Até 3 sabores em embalagem térmica que conserva até 45 minutos.', priceLabel: 'A confirmar' },
      { name: 'Cascão Artesanal Recheado', category: 'Loja', description: 'Casquinha crocante preparada na loja com borda opcional.', priceLabel: 'A confirmar' },
    ],
    blueprint: {
      interactive_kind: 'food_builder',
      catalog_nav_label: 'Sabores',
      interactive_nav_label: 'Montar Pote',
      interactive_title: 'Monte seu pote térmico ou pedido de sobremesa',
      interactive_subtitle: 'Escolha o tamanho da embalagem térmica, os sabores favoritos do dia e acompanhe com casquinhas.',
      highlights: [
        { title: 'Produção Artesanal', detail: 'Receitas frescas sem excesso de ar ou conservantes.' },
        { title: 'Embalagem Térmica', detail: 'Mantém a textura ideal durante todo o trajeto.' },
        { title: 'Opções Zero Leite', detail: 'Sorbets de frutas naturais sempre disponíveis.' },
        { title: 'Casquinhas Extras', detail: 'Leve cascões crocantes embalados para montar em casa.' },
      ],
      process_steps: [
        { step: '01', title: 'Veja os sabores do dia', desc: 'Explore cremes, chocolates e frutas na aba Sabores.' },
        { step: '02', title: 'Escolha pote e coberturas', desc: 'Combine até 3 sabores na Caixa Família 1L.' },
        { step: '03', title: 'Peça direto no WhatsApp', desc: 'Separamos na hora e confirmamos a entrega ou retirada.' },
      ],
      faqs: [
        { q: 'Os potes derretem no delivery?', a: 'Usamos caixas térmicas isoporizadas para manter a consistência firme até chegar.' },
        { q: 'Posso comprar casquinhas avulsas junto com o pote?', a: 'Sim, marque "Cascões embalados à parte" no montador.' },
        { q: 'Existem sabores sem lactose ou zero açúcar?', a: 'Sim, confira nossos sorbets de frutas e versões especiais do dia.' },
      ],
      builder_config: {
        primary_step_label: 'Tamanho do pote / caixa',
        primary_options: [
          { id: 'copinho_2', label: '2 Bolas (Loja/Retirada)', meta: 'Individual' },
          { id: 'pote_500', label: 'Pote Térmico 500 ml', meta: 'Até 2 sabores' },
          { id: 'caixa_1l', label: 'Caixa Família 1 Litro', meta: 'Até 3 sabores' },
        ],
        secondary_step_label: 'Sabores e complementos',
        secondary_options: ['Pistache', 'Ninho c/ Avelã', 'Chocolate Belga', 'Morango (Zero Leite)', 'Cascões extras', 'Calda quente à parte'],
        slots_or_modes: ['Delivery térmico', 'Retirar na sorveteria'],
        extra_field_label: 'Preferência de sabores ou bairro',
        extra_field_placeholder: 'Ex.: 1/2 Pistache, 1/2 Ninho · 2 cascões extras',
        cta_submit_label: 'Pedir sorvete no WhatsApp',
      },
    },
  },

  barbearia: {
    style_preset: 'gastronomy_dark',
    sections: [
      'Página Início — Estilo, precisão e ambiente acolhedor',
      'Página Serviços — Cortes, Barba, Combo e Planos Mensais',
      'Página Agendar — Seleção de serviço, barbeiro e horário rápido',
      'Página Sobre & Dúvidas — Endereço, comodidades e perguntas frequentes',
      'Portal de Validação — Aprovação pelo dono da barbearia',
    ],
    offerings: [
      { name: 'Corte Masculino Personalizado', category: 'Cabelo', badge: 'Principal', description: 'Degradê, social ou tesoura finalizado com lavagem e pomada.', priceLabel: 'Sob consulta' },
      { name: 'Barba com Toalha Quente', category: 'Barba', description: 'Alinhamento na navalha, esfoliação leve e balm hidratante.', priceLabel: 'Sob consulta' },
      { name: 'Combo Corte + Barba', category: 'Combos', badge: 'Mais agendado', description: 'Visual completo com acabamento de sobrancelha incluído.', priceLabel: 'Sob consulta' },
      { name: 'Acabamento & Sobrancelha', category: 'Detalhamento', description: 'Manutenção rápida do pezinho e contorno entre cortes.', priceLabel: 'Sob consulta' },
      { name: 'Corte Infantil', category: 'Infantil', description: 'Atendimento paciente e cuidadoso para crianças.', priceLabel: 'Sob consulta' },
      { name: 'Clube Mensal (Assinatura)', category: 'Planos', badge: 'Recorrente', description: 'Cortes ilimitados durante o mês com valor fixo combinado.', priceLabel: 'Consultar plano' },
    ],
    blueprint: {
      interactive_kind: 'scheduler',
      catalog_nav_label: 'Serviços',
      interactive_nav_label: 'Agendar',
      interactive_title: 'Reserve seu horário sem esperar na cadeira',
      interactive_subtitle: 'Escolha o serviço, selecione o turno preferido e envie sua solicitação de horário diretamente no WhatsApp.',
      highlights: [
        { title: 'Horário Marcado', detail: 'Zero espera: chegue no horário e vá direto para a cadeira.' },
        { title: 'Toalha Quente & Navalha', detail: 'Cuidado clássico de barbearia com produtos profissionais.' },
        { title: 'Clube de Assinatura', detail: 'Mantenha o visual sempre em dia todo mês.' },
        { title: 'Ambiente Completo', detail: 'Café, climatização e boa música enquanto relaxa.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha o serviço', desc: 'Corte, barba, combo completo ou plano mensal.' },
        { step: '02', title: 'Selecione dia e horário', desc: 'Indique seu melhor turno da manhã, tarde ou noite.' },
        { step: '03', title: 'Confirme pelo WhatsApp', desc: 'A recepção confirma o profissional disponível na hora.' },
      ],
      faqs: [
        { q: 'Preciso pagar algum sinal para agendar?', a: 'Não, basta reservar seu horário e o pagamento é feito após o atendimento.' },
        { q: 'Quanto tempo dura o combo Corte + Barba?', a: 'Em média 50 a 60 minutos, feitos sem pressa.' },
        { q: 'Como funciona o Clube Mensal de cortes?', a: 'Você paga uma mensalidade única e pode manter corte ou barba alinhados semanalmente.' },
      ],
      builder_config: {
        primary_step_label: 'Serviço principal',
        primary_options: [
          { id: 'corte', label: 'Corte Masculino', meta: '~35 min' },
          { id: 'barba', label: 'Barba Toalha Quente', meta: '~25 min' },
          { id: 'combo', label: 'Combo Corte + Barba', meta: 'Mais escolhido' },
          { id: 'clube', label: 'Conhecer Clube Mensal', meta: 'Assinatura' },
        ],
        secondary_step_label: 'Preferências de atendimento',
        secondary_options: ['Degradê / Navalhado', 'Corte na tesoura', 'Barba desenhada', 'Sobrancelha na navalha', 'Qualquer barbeiro livre', 'Primeiro horário do dia'],
        slots_or_modes: ['09:00', '10:30', '14:00', '16:30', '18:30', '19:30'],
        extra_field_label: 'Seu nome e dia de preferência',
        extra_field_placeholder: 'Ex.: Lucas · Quinta-feira ou Sábado de manhã',
        cta_submit_label: 'Solicitar horário no WhatsApp',
      },
    },
  },

  'salao de beleza': {
    style_preset: 'clean_boutique',
    sections: [
      'Página Início — Cuidado capilar, coloração e beleza sob medida',
      'Página Serviços — Cabelo, Mechas, Unhas, Maquiagem e Pacotes',
      'Página Agendar — Seleção de especialidade, turno e consultoria prévia',
      'Página Sobre & Dúvidas — Equipe, horários, localização e FAQ',
      'Portal de Validação — Aprovação pelo salão',
    ],
    offerings: [
      { name: 'Corte & Visagismo Feminino', category: 'Cabelo', badge: 'Destaque', description: 'Análise de rosto e textura dos fios com finalização inclusa.', priceLabel: 'Sob consulta' },
      { name: 'Mechas, Iluminado & Coloração', category: 'Colorimetria', badge: 'Especialidade', description: 'Técnicas modernas preservando a saúde e o brilho do fio.', priceLabel: 'Avaliação gratuita' },
      { name: 'Tratamento & Cronograma Capilar', category: 'Tratamentos', description: 'Hidratação profunda, nutrição e reconstrução personalizada.', priceLabel: 'Sob consulta' },
      { name: 'Escova Modelada & Penteados', category: 'Finalização', description: 'Pronta para trabalho, formaturas, casamentos e festas.', priceLabel: 'Sob consulta' },
      { name: 'Manicure, Pedicure & Alongamento', category: 'Unhas', description: 'Esmaltação tradicional, em gel ou blindagem de alta durabilidade.', priceLabel: 'Sob consulta' },
      { name: 'Maquiagem Social & Pacote Noiva', category: 'Produção', description: 'Pele resistente com atendimento exclusivo em eventos.', priceLabel: 'Sob consulta' },
    ],
    blueprint: {
      interactive_kind: 'scheduler',
      catalog_nav_label: 'Serviços',
      interactive_nav_label: 'Agendar',
      interactive_title: 'Agende seu horário ou avaliação capilar',
      interactive_subtitle: 'Escolha o procedimento desejado, seu melhor dia e fale direto com a recepção para garantir sua vaga.',
      highlights: [
        { title: 'Avaliação Transparente', detail: 'Teste de mecha e diagnóstico antes de químicas.' },
        { title: 'Produtos Profissionais', detail: 'Linhas reconhecidas para proteção e durabilidade.' },
        { title: 'Combos de Produção', detail: 'Cabelo, unhas e make coordenados no mesmo dia.' },
        { title: 'Atendimento Consultivo', detail: 'Tire dúvidas e envie fotos de inspiração no WhatsApp.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha a especialidade', desc: 'Cabelo, colorimetria, unhas, tratamento ou produção social.' },
        { step: '02', title: 'Indique dia e turno', desc: 'Informe horários disponíveis na sua semana.' },
        { step: '03', title: 'Confirme no WhatsApp', desc: 'Envie fotos de referência se quiser uma pré-avaliação.' },
      ],
      faqs: [
        { q: 'Preciso fazer teste de mecha antes de iluminar o cabelo?', a: 'Sim, fazemos avaliação segura para garantir o tom ideal sem danificar os fios.' },
        { q: 'É possível fazer mão, pé e escova no mesmo horário?', a: 'Sim! Marque mais de uma opção no agendador para encaixarmos em sequência.' },
        { q: 'Vocês atendem eventos em horários especiais?', a: 'Consulte disponibilidade para noivas, madrinhas e formandas via WhatsApp.' },
      ],
      builder_config: {
        primary_step_label: 'Serviço desejado',
        primary_options: [
          { id: 'corte_escova', label: 'Corte + Tratamento + Escova', meta: 'Cuidados' },
          { id: 'mechas', label: 'Mechas / Coloração (Avaliação)', meta: 'Colorimetria' },
          { id: 'unhas', label: 'Manicure & Pedicure / Gel', meta: 'Unhas' },
          { id: 'producao', label: 'Maquiagem + Penteado', meta: 'Eventos' },
        ],
        secondary_step_label: 'Complementos opcionais',
        secondary_options: ['Hidratação profunda', 'Design de sobrancelhas', 'Esmaltação em gel', 'Tenho foto de inspiração', 'Evento com data marcada'],
        slots_or_modes: ['09:00', '11:00', '14:00', '16:00', '17:30'],
        extra_field_label: 'Seu nome e dia preferido',
        extra_field_placeholder: 'Ex.: Mariana · Sexta-feira à tarde',
        cta_submit_label: 'Reservar horário no salão',
      },
    },
  },

  'clinica de estetica': {
    style_preset: 'editorial_luxury',
    sections: [
      'Página Início — Protocolos clínicos, segurança e cuidado personalizado',
      'Página Protocolos — Facial, Corporal, Laser e Harmonização',
      'Página Avaliação — Pré-avaliação estética e agendamento de consulta',
      'Página Sobre & Dúvidas — Estrutura clínica, profissionais e FAQ',
      'Portal de Validação — Aprovação ou ajustes',
    ],
    offerings: [
      { name: 'Avaliação Clínica Individual', category: 'Diagnóstico', badge: 'Primeiro Passo', description: 'Mapeamento facial ou corporal para indicar o protocolo exato para seu objetivo.', priceLabel: 'Agendar' },
      { name: 'Limpeza de Pele Profunda', category: 'Facial', badge: 'Mais procurada', description: 'Higienização, extração delicada, peelings suaves e máscara calmante.', priceLabel: 'Sob consulta' },
      { name: 'Microagulhamento & Bioestimuladores', category: 'Rejuvenescimento', description: 'Estímulo de colágeno para firmeza, textura e viço da pele.', priceLabel: 'Sob consulta' },
      { name: 'Drenagem Linfática & Modeladora', category: 'Corporal', description: 'Protocolo para alívio de retenção, contorno corporal e bem-estar.', priceLabel: 'Sob consulta' },
      { name: 'Depilação a Laser', category: 'Tecnologia', description: 'Sessões rápidas com ponteiras confortáveis para diversas áreas.', priceLabel: 'Ver pacotes' },
      { name: 'Protocolo Pós-Operatório', category: 'Clínico', description: 'Acompanhamento seguro respeitando liberação médica.', priceLabel: 'Sob consulta' },
    ],
    blueprint: {
      interactive_kind: 'scheduler',
      catalog_nav_label: 'Protocolos',
      interactive_nav_label: 'Avaliação',
      interactive_title: 'Agende sua avaliação estética personalizada',
      interactive_subtitle: 'Selecione seu principal objetivo facial ou corporal para direcionarmos o melhor protocolo clínico.',
      highlights: [
        { title: 'Protocolos Individuais', detail: 'Cada pele e biotipo recebe um plano exclusivo.' },
        { title: 'Ambiente Higienizado', detail: 'Padrão clínico rigoroso e produtos certificados.' },
        { title: 'Tecnologia Segura', detail: 'Equipamentos revisados e profissionais habilitados.' },
        { title: 'Acompanhamento Próximo', detail: 'Orientações completas antes e depois de cada sessão.' },
      ],
      process_steps: [
        { step: '01', title: 'Defina seu objetivo', desc: 'Facial, corporal, rejuvenescimento ou depilação.' },
        { step: '02', title: 'Escolha dia e turno', desc: 'Horários flexíveis para sua rotina de trabalho.' },
        { step: '03', title: 'Fale com a clínica', desc: 'Receba confirmação e orientações pré-avaliação pelo WhatsApp.' },
      ],
      faqs: [
        { q: 'Os valores são informados na avaliação?', a: 'Sim! Como cada protocolo varia em número de sessões, montamos o plano transparente após avaliar você.' },
        { q: 'Limpeza de pele deixa o rosto muito vermelho?', a: 'Utilizamos ativos calmantes e LED para sair confortável já no mesmo dia.' },
        { q: 'Vocês trabalham com pacotes de sessões?', a: 'Sim, existem condições especiais para protocolos combinados.' },
      ],
      builder_config: {
        primary_step_label: 'Objetivo principal',
        primary_options: [
          { id: 'facial', label: 'Cuidado Facial / Limpeza', meta: 'Pele saudável' },
          { id: 'rejuvenescimento', label: 'Colágeno & Rejuvenescimento', meta: 'Protocolo avançado' },
          { id: 'corporal', label: 'Estética Corporal / Drenagem', meta: 'Contorno & bem-estar' },
          { id: 'laser', label: 'Depilação a Laser', meta: 'Pacotes por área' },
        ],
        secondary_step_label: 'Observações importantes',
        secondary_options: ['Primeira visita à clínica', 'Pele sensível', 'Interesse em pacote', 'Já realizei avaliação antes'],
        slots_or_modes: ['09:00', '11:00', '14:30', '16:30', '18:00'],
        extra_field_label: 'Seu nome e região / dúvida principal',
        extra_field_placeholder: 'Ex.: Fernanda · Gostaria de avaliação para manchas e limpeza',
        cta_submit_label: 'Agendar avaliação pelo WhatsApp',
      },
    },
  },

  'pet shop': {
    style_preset: 'modern_catalog',
    sections: [
      'Página Início — Banho e tosa acolhedor + produtos para o seu pet',
      'Página Serviços — Banho, Tosa, Rações e Farmácia/Acessórios',
      'Página Banho e Tosa — Agendamento por porte, pelagem e Táxi Dog',
      'Página Sobre & Dúvidas — Estrutura sem estresse, entrega e FAQ',
      'Portal de Validação — Aprovação pelo responsável',
    ],
    offerings: [
      { name: 'Banho Relaxante & Secagem Segura', category: 'Estética Pet', badge: 'Sem estresse', description: 'Shampoo neutro/hipoalergênico, corte de unhas e limpeza de ouvidos.', priceLabel: 'Por porte' },
      { name: 'Tosa Higiênica ou na Tesoura', category: 'Estética Pet', description: 'Acabamento respeitando a raça e o conforto térmico do animal.', priceLabel: 'Por porte' },
      { name: 'Hidratação & Desembolo', category: 'Cuidados', description: 'Ideal para pelos longos mantendo maciez sem puxar os nós.', priceLabel: 'Sob consulta' },
      { name: 'Rações Super Premium (Entrega)', category: 'Alimentação', badge: 'Entrega local', description: 'Pacotes para filhotes, adultos, castrados e porte pequeno/grande.', priceLabel: 'Consultar estoque' },
      { name: 'Antipulgas, Vermífugos & Higiene', category: 'Farmácia Pet', description: 'Proteção mensal orientada conforme o peso do seu cão ou gato.', priceLabel: 'Consultar' },
      { name: 'Brinquedos, Camas & Guias', category: 'Acessórios', description: 'Itens resistentes para enriquecimento ambiental e passeios.', priceLabel: 'Ver vitrine' },
    ],
    blueprint: {
      interactive_kind: 'scheduler',
      catalog_nav_label: 'Serviços',
      interactive_nav_label: 'Banho e Tosa',
      interactive_title: 'Agende o Banho & Tosa ou solicite Táxi Dog',
      interactive_subtitle: 'Informe o porte do seu pet, o serviço desejado e se precisa de busca e entrega em casa.',
      highlights: [
        { title: 'Ambiente Tranquilo', detail: 'Baixos níveis de ruído e secadores adequados para pets sensíveis.' },
        { title: 'Serviço Táxi Dog', detail: 'Buscamos e devolvemos seu pet com segurança em horários agendados.' },
        { title: 'Rações na Porta', detail: 'Peça o pacote de ração pelo WhatsApp sem carregar peso.' },
        { title: 'Cosmética Segura', detail: 'Produtos veterinários neutros e sem irritação para pele.' },
      ],
      process_steps: [
        { step: '01', title: 'Informe o porte do pet', desc: 'Pequeno, médio, grande ou atendimento especial para gatos.' },
        { step: '02', title: 'Escolha banho, tosa e extras', desc: 'Marque hidratação, desembolo ou Táxi Dog.' },
        { step: '03', title: 'Confirme o horário', desc: 'Nossa equipe responde com a melhor janela disponível.' },
      ],
      faqs: [
        { q: 'Vocês atendem gatos no banho ou apenas cães?', a: 'Informe "Gato" no agendador para separarmos horário tranquilo sem cães no local.' },
        { q: 'O serviço inclui corte de unhas e limpeza de ouvidos?', a: 'Sim! Todo banho completo inclui corte de unhas, limpeza auricular e escovação.' },
        { q: 'Vocês entregam ração no mesmo dia?', a: 'Sim, conforme rota de entregas do bairro — consulte pelo WhatsApp.' },
      ],
      builder_config: {
        primary_step_label: 'Porte / Tipo do pet',
        primary_options: [
          { id: 'pequeno', label: 'Cão Porte Pequeno (até 10kg)', meta: 'Ex.: Shih-tzu, Spitz' },
          { id: 'medio', label: 'Cão Porte Médio (11 a 25kg)', meta: 'Ex.: Beagle, Border' },
          { id: 'grande', label: 'Cão Porte Grande (26kg+)', meta: 'Ex.: Golden, Labrador' },
          { id: 'gato', label: 'Gato (Horário exclusivo)', meta: 'Ambiente calmo' },
        ],
        secondary_step_label: 'Serviços e necessidades',
        secondary_options: ['Banho completo', 'Tosa higiênica', 'Tosa na máquina/tesoura', 'Hidratação de pelos', 'Precisa de Táxi Dog', 'Enviar foto da carteira de vacina'],
        slots_or_modes: ['Manhã (08:30–11:30)', 'Tarde (13:30–17:00)'],
        extra_field_label: 'Nome do pet, raça e bairro (se Táxi Dog)',
        extra_field_placeholder: 'Ex.: Thor · Golden · Precisa buscar na Rua Bahia, 50',
        cta_submit_label: 'Agendar banho e tosa no WhatsApp',
      },
    },
  },

  'oficina mecanica': {
    style_preset: 'tech_services',
    sections: [
      'Página Início — Diagnóstico preciso, peças originais e orçamento claro',
      'Página Serviços — Revisão, Freios, Suspensão, Injeção e Ar-condicionado',
      'Página Orçamento — Checklist interativo por modelo, KM e sintomas',
      'Página Sobre & Dúvidas — Garantia, formas de pagamento e FAQ',
      'Portal de Validação — Aprovação pelo gestor da oficina',
    ],
    offerings: [
      { name: 'Revisão Preventiva Completa', category: 'Preventiva', badge: 'Recomendada', description: 'Troca de óleo, filtros, velas e inspeção de 30 itens de segurança.', priceLabel: 'Pedir orçamento' },
      { name: 'Diagnóstico Eletrônico (Scanner)', category: 'Eletrônica', description: 'Leitura precisa de falhas de injeção, sensores, ABS e câmbio.', priceLabel: 'Agendar' },
      { name: 'Freios, Pastilhas & Discos', category: 'Segurança', description: 'Substituição com sangria de fluido e medição de desgaste.', priceLabel: 'Pedir orçamento' },
      { name: 'Suspensão, Alinhamento & Balanceamento', category: 'Rodagem', description: 'Amortecedores, bandejas, pivôs e estabilidade em pista.', priceLabel: 'Pedir orçamento' },
      { name: 'Higienização & Carga de Ar-Condicionado', category: 'Conforto', description: 'Troca de filtro de cabine, teste de vazamento e gás refrigerante.', priceLabel: 'Consultar' },
      { name: 'Correia Dentada & Arrefecimento', category: 'Motor', badge: 'Essencial', description: 'Prevenção de superaquecimento e danos graves ao motor.', priceLabel: 'Pedir orçamento' },
    ],
    blueprint: {
      interactive_kind: 'quote_estimator',
      catalog_nav_label: 'Serviços',
      interactive_nav_label: 'Orçamento',
      interactive_title: 'Solicite pré-orçamento ou agende box técnico',
      interactive_subtitle: 'Informe modelo, ano e os serviços/sintomas percebidos para agilizar o atendimento antes mesmo de levar o carro.',
      highlights: [
        { title: 'Orçamento Aprovado Antes', detail: 'Nada é trocado sem sua autorização prévia com valores claros.' },
        { title: 'Fotos & Vídeos da Peça', detail: 'Transparência mostrando o diagnóstico real pelo WhatsApp.' },
        { title: 'Garantia de Serviço', detail: 'Peças de primeira linha e garantia registrada na nota.' },
        { title: 'Atendimento Multimarca', detail: 'Nacionais, importados, SUVs e utilitários leves.' },
      ],
      process_steps: [
        { step: '01', title: 'Informe modelo e sintomas', desc: 'Use o checklist interativo para marcar o que está sentindo no carro.' },
        { step: '02', title: 'Receba agendamento de box', desc: 'Confirmamos o melhor horário de recebimento do veículo.' },
        { step: '03', title: 'Acompanhe pelo WhatsApp', desc: 'Receba o laudo completo e aprove tudo de forma digital.' },
      ],
      faqs: [
        { q: 'Posso agendar apenas para passar o scanner ou revisão de viagem?', a: 'Sim! Marque "Diagnóstico / Revisão de Viagem" e reservamos o horário.' },
        { q: 'A oficina mostra as peças substituídas?', a: 'Sim, enviamos foto/vídeo durante o reparo e devolvemos ou mostramos as peças antigas.' },
        { q: 'Aceitam parcelamento no cartão?', a: 'Sim, consulte condições e número de parcelas conforme o valor do serviço.' },
      ],
      builder_config: {
        primary_step_label: 'Tipo de atendimento',
        primary_options: [
          { id: 'revisao', label: 'Revisão Preventiva / Óleo', meta: 'Por KM' },
          { id: 'barulho', label: 'Barulho / Freios / Suspensão', meta: 'Inspeção' },
          { id: 'luz_painel', label: 'Luz no Painel / Scanner', meta: 'Injeção/Eletrônica' },
          { id: 'ar_viagem', label: 'Ar-Condicionado / Pré-Viagem', meta: 'Check-up' },
        ],
        secondary_step_label: 'Checklist do que você precisa',
        secondary_options: ['Troca de óleo e filtros', 'Pastilhas / freio', 'Barulho na suspensão', 'Ar-condicionado fraco', 'Bateria / Alternador', 'Correia dentada', 'Carro falhando'],
        slots_or_modes: ['Deixar carro às 08h', 'Período da Manhã', 'Período da Tarde', 'Preciso só de orçamento inicial'],
        extra_field_label: 'Veículo (Marca, Modelo, Ano e KM aprox.)',
        extra_field_placeholder: 'Ex.: Honda Civic 2019 · 72.000 km · Barulho ao frear',
        cta_submit_label: 'Enviar ficha do carro no WhatsApp',
      },
    },
  },

  academia: {
    style_preset: 'tech_services',
    sections: [
      'Página Início — Equipamentos modernos, orientação próxima e resultado real',
      'Página Modalidades — Musculação, Funcional, Lutas/Cardio e Avaliação',
      'Página Planos — Comparador Mensal, Trimestral, Anual + Aula Experimental',
      'Página Sobre & Dúvidas — Grade horária, estrutura e perguntas frequentes',
      'Portal de Validação — Aprovação pelo gestor da academia',
    ],
    offerings: [
      { name: 'Musculação Completa', category: 'Força', badge: 'Livre acesso', description: 'Maquinário revisado e fichas atualizadas periodicamente por professores.', priceLabel: 'Nos planos' },
      { name: 'Treinamento Funcional & HIIT', category: 'Coletivas', description: 'Aulas dinâmicas em turmas para condicionamento e queima calórica.', priceLabel: 'Nos planos' },
      { name: 'Avaliação Física & Bioimpedância', category: 'Acompanhamento', description: 'Mapeamento inicial para traçar metas seguras de evolução.', priceLabel: 'Consultar' },
      { name: 'Acompanhamento para Iniciantes', category: 'Adaptação', badge: 'Acolhimento', description: 'Treinos introdutórios explicando execução correta de cada aparelho.', priceLabel: 'Incluso' },
      { name: 'Espaço Cardio & Ergometria', category: 'Resistência', description: 'Esteiras, bikes e elípticos disponíveis em todos os horários.', priceLabel: 'Incluso' },
      { name: 'Aula Experimental Gratuita', category: 'Visita', badge: 'Sem compromisso', description: 'Venha conhecer a estrutura e treinar 1 dia gratuitamente.', priceLabel: 'Agendar grátis' },
    ],
    blueprint: {
      interactive_kind: 'membership_plans',
      catalog_nav_label: 'Modalidades',
      interactive_nav_label: 'Planos',
      interactive_title: 'Compare planos e agende sua aula experimental',
      interactive_subtitle: 'Escolha a frequência ideal e o objetivo do seu treino para receber valores atualizados no WhatsApp.',
      highlights: [
        { title: 'Professores no Salão', detail: 'Orientação técnica constante para evitar lesões.' },
        { title: 'Horário Estendido', detail: 'Abertura cedo até a noite para encaixar na sua agenda.' },
        { title: 'Climatização & Vestiários', detail: 'Conforto antes e depois do treino.' },
        { title: 'Aula Teste Grátis', detail: 'Experimente a estrutura antes de fechar sua matrícula.' },
      ],
      process_steps: [
        { step: '01', title: 'Compare as opções', desc: 'Veja planos recorrentes, trimestrais ou acesso livre.' },
        { step: '02', title: 'Marque suas modalidades', desc: 'Indique se busca hipertrofia, emagrecimento ou saúde.' },
        { step: '03', title: 'Agende seu treino teste', desc: 'Receba os valores oficiais e confirme seu horário no WhatsApp.' },
      ],
      faqs: [
        { q: 'Preciso pagar taxa de matrícula alta?', a: 'Consulte campanhas vigentes de isenção de matrícula direto pelo WhatsApp.' },
        { q: 'Vocês aceitam Gympass / TotalPass?', a: 'Pergunte no atendimento quais planos corporativos são aceitos na unidade.' },
        { q: 'Nunca treinei antes, terei acompanhamento?', a: 'Sim! Montamos seu treino adaptativo e acompanhamos os primeiros movimentos.' },
      ],
      builder_config: {
        primary_step_label: 'Qual plano quer consultar?',
        primary_options: [
          { id: 'experimental', label: 'Aula Experimental Grátis', meta: '1 dia grátis' },
          { id: 'mensal', label: 'Plano Mensal Flexível', meta: 'Sem fidelidade' },
          { id: 'trimestral', label: 'Plano Trimestral / Semestral', meta: 'Desconto médio' },
          { id: 'anual', label: 'Plano Anual Completo', meta: 'Melhor custo/mês' },
        ],
        secondary_step_label: 'Seu objetivo e interesse',
        secondary_options: ['Ganho de massa / Musculação', 'Emagrecimento / Funcional', 'Condicionamento e saúde', 'Sou iniciante', 'Treino com amigos/casal', 'Horário de pico (18h–21h)'],
        slots_or_modes: ['Manhã (06h–11h)', 'Almoço / Tarde (12h–17h)', 'Noite (18h–22h)'],
        extra_field_label: 'Seu nome e dúvida sobre valores/Gympass',
        extra_field_placeholder: 'Ex.: Rafael · Quero agendar aula teste amanhã às 19h',
        cta_submit_label: 'Receber tabela de planos / agendar no WhatsApp',
      },
    },
  },

  lavanderia: {
    style_preset: 'modern_catalog',
    sections: [
      'Página Início — Coleta, lavagem profissional e entrega dobrada',
      'Página Pacotes — Cestos Diários, Edredons, Camisas e Tapetes',
      'Página Coleta — Calculadora de cesto e agendamento de coleta em casa',
      'Página Sobre & Dúvidas — Prazos, higienização e perguntas frequentes',
      'Portal de Validação — Aprovação pela lavanderia',
    ],
    offerings: [
      { name: 'Cesto Dia a Dia (Lava + Seca + Dobra)', category: 'Pacotes', badge: 'Mais econômico', description: 'Roupas cotidianas separadas por cor, higienizadas e prontas para guardar.', priceLabel: 'Por cesto/kg' },
      { name: 'Edredons, Cobertores & Mantas', category: 'Cama & Banho', description: 'Lavagem profunda antiácaros em máquinas de grande capacidade.', priceLabel: 'Por peça' },
      { name: 'Camisas Sociais & Alfaiataria', category: 'Passadoria', description: 'Lavagem delicada e passadoria a vapor entregues no cabide.', priceLabel: 'Consultar' },
      { name: 'Ternos & Vestidos de Festa', category: 'Especiais', description: 'Tratamento específico para tecidos nobres e delicados.', priceLabel: 'Sob avaliação' },
      { name: 'Tapetes & Cortinas', category: 'Casa', badge: 'Coleta grátis', description: 'Remoção de poeira e odores com secagem controlada.', priceLabel: 'Por m²' },
      { name: 'Planos Mensais (4 Cestos)', category: 'Assinatura', description: 'Coleta semanal fixa para solteiros, casais ou famílias.', priceLabel: 'Ver planos' },
    ],
    blueprint: {
      interactive_kind: 'quote_estimator',
      catalog_nav_label: 'Pacotes',
      interactive_nav_label: 'Coleta',
      interactive_title: 'Calcule suas peças e agende a coleta em domicílio',
      interactive_subtitle: 'Selecione o tipo de cesto ou peças especiais e informe o bairro para buscarmos suas roupas.',
      highlights: [
        { title: 'Busca e Entrega', detail: 'Não perca tempo no trânsito: coletamos na portaria ou endereço.' },
        { title: 'Água Tratada & Hipoalergênica', detail: 'Produtos profissionais sem agredir tecidos ou pele.' },
        { title: 'Roupas Prontas no Armário', detail: 'Entregues cheirosas, dobradas ou passadas em cabide.' },
        { title: 'Prazo Garantido', detail: 'Serviço padrão em até 48h ou expresso no mesmo dia.' },
      ],
      process_steps: [
        { step: '01', title: 'Informe o que vai lavar', desc: 'Cesto do dia a dia, edredons, camisas sociais ou tapetes.' },
        { step: '02', title: 'Escolha janela de coleta', desc: 'Manhã ou tarde no seu condomínio, casa ou escritório.' },
        { step: '03', title: 'Receba tudo pronto', desc: 'Acompanhe prazos e pague via Pix/Cartão na entrega.' },
      ],
      faqs: [
        { q: 'Vocês misturam roupas de clientes diferentes na máquina?', a: 'Nunca! Cada cesto é lavado individualmente com separação por cores.' },
        { q: 'Qual o prazo para entrega de edredons e camisas?', a: 'Normalmente entre 48h e 72h úteis conforme volume.' },
        { q: 'A coleta tem taxa adicional?', a: 'Confirme se o seu bairro possui coleta gratuita conforme valor do pacote.' },
      ],
      builder_config: {
        primary_step_label: 'Tipo de lavagem',
        primary_options: [
          { id: 'cesto', label: 'Cesto Dia a Dia (Lava, Seca e Dobra)', meta: 'Mais pedido' },
          { id: 'edredom', label: 'Edredons / Cama & Banho', meta: 'Antiácaros' },
          { id: 'passadoria', label: 'Camisas Sociais / Passadoria', meta: 'No cabide' },
          { id: 'tapete', label: 'Tapetes / Cortinas / Especiais', meta: 'Sob medida' },
        ],
        secondary_step_label: 'Detalhes do pedido',
        secondary_options: ['Preciso de coleta em casa', 'Vou levar na loja', 'Incluir passadoria', 'Peças com manchas', 'Tenho interesse em plano mensal', 'Serviço expresso'],
        slots_or_modes: ['Coleta Manhã (08h–12h)', 'Coleta Tarde (13h–18h)'],
        extra_field_label: 'Quantidade aproximada e endereço/bairro',
        extra_field_placeholder: 'Ex.: 1 cesto + 2 edredons casal · Edifício Aurora, Centro',
        cta_submit_label: 'Solicitar coleta e orçamento no WhatsApp',
      },
    },
  },

  'assistencia tecnica': {
    style_preset: 'tech_services',
    sections: [
      'Página Início — Diagnóstico honesto, reparo rápido e garantia de 90 dias',
      'Página Serviços — Telas, Baterias, Placas, Notebooks e Upgrades SSD',
      'Página Orçamento — Pré-orçamento interativo por aparelho e defeito',
      'Página Sobre & Dúvidas — Prazos, privacidade de dados e FAQ',
      'Portal de Validação — Aprovação pela assistência técnica',
    ],
    offerings: [
      { name: 'Troca de Tela & Vidro Original/Prime', category: 'Smartphones', badge: 'No mesmo dia', description: 'Substituição precisa preservando sensores, Face ID e toque.', priceLabel: 'Consultar modelo' },
      { name: 'Substituição de Bateria', category: 'Smartphones', description: 'Autonomia restaurada com células testadas e vedação refeita.', priceLabel: 'Consultar modelo' },
      { name: 'Limpeza Química & Recuperação de Placa', category: 'Avançado', description: 'Solução para aparelho que molhou ou não liga mais.', priceLabel: 'Avaliação gratuita' },
      { name: 'Formatação, Backup & Upgrade SSD/RAM', category: 'Notebooks & PCs', badge: 'Até 5x mais rápido', description: 'Deixe seu notebook lento pronto para trabalho e estudos.', priceLabel: 'Orçamento' },
      { name: 'Troca de Teclado, Conector & Dobradiça', category: 'Notebooks & PCs', description: 'Reparo estrutural e elétrico em todas as principais marcas.', priceLabel: 'Orçamento' },
      { name: 'Manutenção Preventiva de Consoles', category: 'Games', description: 'Limpeza interna e troca de pasta térmica reduzindo ruído e calor.', priceLabel: 'Consultar' },
    ],
    blueprint: {
      interactive_kind: 'quote_estimator',
      catalog_nav_label: 'Serviços',
      interactive_nav_label: 'Orçamento',
      interactive_title: 'Calcule seu pré-orçamento técnico',
      interactive_subtitle: 'Escolha o tipo de aparelho, marque o sintoma e informe o modelo exato para receber prazo e estimativa sem compromisso.',
      highlights: [
        { title: 'Diagnóstico Claro', detail: 'Você sabe exatamente qual peça precisa e quanto custa antes de aprovar.' },
        { title: 'Privacidade Preservada', detail: 'Sempre que possível realizamos reparos sem apagar seus arquivos.' },
        { title: 'Garantia de 90 Dias', detail: 'Peças selecionadas com garantia por escrito na ordem de serviço.' },
        { title: 'Reparo Expresso', detail: 'Trocas de tela e bateria muitas vezes concluídas em poucas horas.' },
      ],
      process_steps: [
        { step: '01', title: 'Informe aparelho e defeito', desc: 'Smartphone, notebook, tablet ou console.' },
        { step: '02', title: 'Receba estimativa rápida', desc: 'Consultamos disponibilidade de peça no estoque na hora.' },
        { step: '03', title: 'Aprove em bancada', desc: 'Teste completo na entrega com garantia assinada.' },
      ],
      faqs: [
        { q: 'Vou perder minhas fotos e conversas ao consertar o aparelho?', a: 'Em trocas de tela, bateria ou conector seus dados permanecem intactos; em notebooks fazemos backup se solicitado.' },
        { q: 'Qual o prazo médio da avaliação gratuita?', a: 'Avaliações simples saem na hora; análises de placa levam de 24h a 48h.' },
        { q: 'Vocês oferecem garantia após o conserto?', a: 'Sim, 90 dias de garantia legal cobrindo o serviço e a peça substituída.' },
      ],
      builder_config: {
        primary_step_label: 'Categoria do equipamento',
        primary_options: [
          { id: 'celular', label: 'Smartphone / Tablet', meta: 'iPhone / Android' },
          { id: 'notebook', label: 'Notebook / Ultrabook', meta: 'Windows / Mac' },
          { id: 'desktop', label: 'Desktop / PC Gamer', meta: 'Montagem / Reparo' },
          { id: 'console', label: 'Videogame / Console', meta: 'PS / Xbox / Switch' },
        ],
        secondary_step_label: 'O que está acontecendo?',
        secondary_options: ['Tela quebrada / sem toque', 'Bateria viciada / não carrega', 'Caiu na água / não liga', 'Lentidão / Precisa de SSD', 'Conector frouxo', 'Superaquecimento / Limpeza'],
        slots_or_modes: ['Vou levar na loja', 'Consultar retirada/entrega'],
        extra_field_label: 'Marca e modelo exato (ex.: iPhone 13, Dell Inspiron 15)',
        extra_field_placeholder: 'Ex.: Samsung Galaxy S22 · Tela trincada mas dá imagem',
        cta_submit_label: 'Pedir orçamento técnico no WhatsApp',
      },
    },
  },

  'roupas e acessorios': {
    style_preset: 'editorial_luxury',
    sections: [
      'Página Início — Editorial da coleção, lookbook e curadoria autoral',
      'Página Coleção — Alfaiataria, Vestidos, Bolsas e Semijoias por categoria',
      'Página Provador — Seletor de tamanho, cor, tabela de medidas e reserva na loja',
      'Página Sobre & Dúvidas — Trocas, retirada, entrega local e FAQ',
      'Portal de Validação — Aprovação pelo lojista',
    ],
    offerings: [
      { name: 'Blazer & Calça Alfaiataria Linho', category: 'Alfaiataria', badge: 'Coleção Nova', description: 'Caimento estruturado e tecido respirável para trabalhar ou jantar.', priceLabel: 'Sob consulta' },
      { name: 'Vestido Midi Fluido', category: 'Vestidos', badge: 'Destaque', description: 'Modelagem atemporal que acompanha tênis, rasteiras ou salto.', priceLabel: 'Sob consulta' },
      { name: 'Camisa & Tricô Essencial', category: 'Casuais', description: 'Peças versáteis em algodão macio e cores fáceis de combinar.', priceLabel: 'Sob consulta' },
      { name: 'Bolsa Tiracolo Couro Estruturada', category: 'Bolsas', description: 'Metais discretos e divisórias internas pensadas para o dia todo.', priceLabel: 'Sob consulta' },
      { name: 'Semijoias Banhadas & Óculos Solar', category: 'Acessórios', description: 'Brincos, correntes e armações selecionadas para finalizar o look.', priceLabel: 'Sob consulta' },
      { name: 'Consultoria de Look & Sacola em Casa', category: 'Atendimento', badge: 'Exclusivo', description: 'Separe suas numerações para provar com calma ou retirar na loja.', priceLabel: 'Reservar' },
    ],
    blueprint: {
      interactive_kind: 'fashion_fitting',
      catalog_nav_label: 'Coleção',
      interactive_nav_label: 'Provador',
      interactive_title: 'Provador virtual e reserva de peças',
      interactive_subtitle: 'Consulte o guia rápido de medidas, selecione sua numeração e peça à vendedora para separar os looks antes de ir à loja ou receber em casa.',
      highlights: [
        { title: 'Curadoria Atualizada', detail: 'Peças selecionadas em tiragem limitada toda semana.' },
        { title: 'Reserva de Numeração', detail: 'Seguramos seu tamanho por WhatsApp antes de esgotar.' },
        { title: 'Entrega ou Provador', detail: 'Prove com tranquilidade na boutique ou receba no endereço.' },
        { title: 'Atendimento Consultivo', detail: 'Fotos reais no corpo, medidas em cm e dicas de combinação.' },
      ],
      process_steps: [
        { step: '01', title: 'Escolha as peças da coleção', desc: 'Marque os modelos favoritos na aba Coleção.' },
        { step: '02', title: 'Selecione tamanho e cor', desc: 'Use o guia de medidas do Provador para confirmar PP ao GG.' },
        { step: '03', title: 'Reserve pelo WhatsApp', desc: 'A consultora confirma estoque real e separa seu pacote.' },
      ],
      faqs: [
        { q: 'Posso trocar caso o tamanho não sirva?', a: 'Sim! Trocas são feitas sem complicação dentro do prazo da loja com etiqueta intacta.' },
        { q: 'Vocês enviam fotos reais das peças e medidas da fita métrica?', a: 'Sim, basta solicitar no WhatsApp antes de fechar a compra.' },
        { q: 'Fazem entrega no mesmo dia na cidade?', a: 'Sim, para pedidos confirmados em horário comercial via motoboy local.' },
      ],
      builder_config: {
        primary_step_label: 'Numeração preferida',
        primary_options: [
          { id: 'PP', label: 'PP (34–36)', meta: 'Busto 82–86cm' },
          { id: 'P', label: 'P (38)', meta: 'Busto 87–91cm' },
          { id: 'M', label: 'M (40–42)', meta: 'Busto 92–97cm' },
          { id: 'G', label: 'G / GG (44–46)', meta: 'Busto 98–106cm' },
        ],
        secondary_step_label: 'Preferências de estilo e cor',
        secondary_options: ['Tons neutros (Off-white/Bege)', 'Preto clássico', 'Cores vibrantes', 'Quero combinar bolsa/acessório', 'Separar no provador da loja', 'Receber via entrega local'],
        slots_or_modes: ['Retirar / Provar na loja', 'Entrega no endereço', 'Enviar fotos reais antes'],
        extra_field_label: 'Peças ou ocasião desejada',
        extra_field_placeholder: 'Ex.: Blazer Linho M + Bolsa Tiracolo · Ocasião: trabalho/evento',
        cta_submit_label: 'Reservar numeração no WhatsApp',
      },
    },
  },
};

export function getRichPresetForNiche(
  niche: string,
  segment: 'food' | 'servicos' = 'servicos',
): NicheRichPreset {
  const key = normalizeNicheKey(niche);
  if (NICHE_RICH_PRESETS[key]) return NICHE_RICH_PRESETS[key];
  for (const [k, preset] of Object.entries(NICHE_RICH_PRESETS)) {
    if (key.includes(k) || k.includes(key)) return preset;
  }
  return segment === 'food' ? NICHE_RICH_PRESETS.restaurante : NICHE_RICH_PRESETS['oficina mecanica'];
}

export function getBlueprintForNiche(
  niche: string,
  segment: 'food' | 'servicos' = 'servicos',
): TemplateNicheBlueprint {
  return getRichPresetForNiche(niche, segment).blueprint;
}
