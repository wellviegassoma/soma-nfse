// SOMA Agente — contagem de entrada (docs/produtividade.md, fase 5).
//
// Conta QUANTAS teclas, QUANTOS cliques e QUANTAS cópias (Ctrl+C / recortar)
// aconteceram, para o painel apontar trabalho manual que dá para automatizar.
//
// NÃO registra qual tecla foi apertada, o que foi digitado nem o que foi
// copiado: do teclado só lê o indicador "apertou/soltou"; da área de
// transferência só recebe o aviso de que o conteúdo mudou, sem abri-la.
//
// Usa Raw Input (RegisterRawInputDevices), que entrega os eventos a uma janela
// invisível do próprio agente. Não instala gancho de teclado
// (SetWindowsHookEx), que é o que antivírus costuma tratar como suspeito.

using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace SomaAgente
{
    sealed class ContadorEntrada : NativeWindow
    {
        static int teclas, cliques, copias;
        int ultimaCopia;

        const int WM_INPUT = 0x00FF;
        const int WM_CLIPBOARDUPDATE = 0x031D;
        const uint RID_INPUT = 0x10000003;
        const uint RIDEV_INPUTSINK = 0x00000100;
        const uint RIM_TYPEMOUSE = 0;
        const uint RIM_TYPEKEYBOARD = 1;
        const ushort RI_KEY_BREAK = 1;
        // Botão esquerdo, direito e do meio apertados.
        const ushort BOTOES_APERTADOS = 0x0001 | 0x0004 | 0x0010;

        [StructLayout(LayoutKind.Sequential)]
        struct RAWINPUTDEVICE
        {
            public ushort UsagePage;
            public ushort Usage;
            public uint Flags;
            public IntPtr Target;
        }

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] devices, uint count, uint size);

        [DllImport("user32.dll")]
        static extern uint GetRawInputData(IntPtr hRawInput, uint command, IntPtr data, ref uint size, uint headerSize);

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool AddClipboardFormatListener(IntPtr hwnd);

        // RAWINPUTHEADER: dwType, dwSize, hDevice, wParam.
        static readonly int Cabecalho = 8 + 2 * IntPtr.Size;
        readonly IntPtr buffer = Marshal.AllocHGlobal(256);

        /// <summary>Chamar na thread da interface, antes de Application.Run. Falha não derruba o agente.</summary>
        public static ContadorEntrada Iniciar()
        {
            try
            {
                ContadorEntrada c = new ContadorEntrada();
                c.CreateHandle(new CreateParams());

                RAWINPUTDEVICE[] d = new RAWINPUTDEVICE[2];
                d[0].UsagePage = 1; d[0].Usage = 6; d[0].Flags = RIDEV_INPUTSINK; d[0].Target = c.Handle; // teclado
                d[1].UsagePage = 1; d[1].Usage = 2; d[1].Flags = RIDEV_INPUTSINK; d[1].Target = c.Handle; // mouse
                if (!RegisterRawInputDevices(d, 2, (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE))))
                {
                    Registro.Escrever("contagem de entrada: não registrou (erro " + Marshal.GetLastWin32Error() + ")");
                }
                if (!AddClipboardFormatListener(c.Handle))
                {
                    Registro.Escrever("contagem de cópias: não registrou (erro " + Marshal.GetLastWin32Error() + ")");
                }
                return c;
            }
            catch (Exception ex)
            {
                Registro.Escrever("contagem de entrada: " + ex.Message);
                return null;
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_INPUT)
            {
                try
                {
                    uint tamanho = 256;
                    uint lido = GetRawInputData(m.LParam, RID_INPUT, buffer, ref tamanho, (uint)Cabecalho);
                    if (lido != 0xFFFFFFFF && lido >= Cabecalho + 4)
                    {
                        uint tipo = (uint)Marshal.ReadInt32(buffer, 0);
                        if (tipo == RIM_TYPEKEYBOARD)
                        {
                            // RAWKEYBOARD: MakeCode (2), Flags (2), ... Só o Flags é lido.
                            ushort flags = (ushort)Marshal.ReadInt16(buffer, Cabecalho + 2);
                            if ((flags & RI_KEY_BREAK) == 0) Interlocked.Increment(ref teclas);
                        }
                        else if (tipo == RIM_TYPEMOUSE)
                        {
                            // RAWMOUSE: usFlags (2), enchimento (2), usButtonFlags (2), ...
                            ushort botoes = (ushort)Marshal.ReadInt16(buffer, Cabecalho + 4);
                            if ((botoes & BOTOES_APERTADOS) != 0) Interlocked.Increment(ref cliques);
                        }
                    }
                }
                catch
                {
                }
            }
            else if (m.Msg == WM_CLIPBOARDUPDATE)
            {
                // Uma cópia só costuma gerar dois ou mais avisos seguidos (o programa
                // grava em etapas): avisos a menos de 250 ms do anterior não contam.
                int agora = Environment.TickCount;
                if (unchecked(agora - ultimaCopia) >= 250 || ultimaCopia == 0)
                {
                    Interlocked.Increment(ref copias);
                }
                ultimaCopia = agora;
            }
            base.WndProc(ref m);
        }

        /// <summary>Entrega o que foi contado desde a última chamada e zera.</summary>
        public static void Retirar(out int t, out int c, out int k)
        {
            t = Interlocked.Exchange(ref teclas, 0);
            c = Interlocked.Exchange(ref cliques, 0);
            k = Interlocked.Exchange(ref copias, 0);
        }
    }
}
