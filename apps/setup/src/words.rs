//! Every word the setup shows, in Portuguese and in English.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
    Pt,
    En,
}

impl Lang {
    /// Portuguese for Portuguese systems ("pt-BR", "pt_BR.UTF-8"), English for the rest.
    pub fn of(locale: &str) -> Self {
        if locale.to_ascii_lowercase().starts_with("pt") {
            Self::Pt
        } else {
            Self::En
        }
    }
}

macro_rules! words {
    ($($name:ident: $pt:literal, $en:literal;)*) => {
        pub struct Words { $(pub $name: &'static str,)* }
        const PT: Words = Words { $($name: $pt,)* };
        const EN: Words = Words { $($name: $en,)* };
    };
}

words! {
    window_install: "Instalar o Brixell Slicer", "Install Brixell Slicer";
    window_remove: "Remover o Brixell Slicer", "Remove Brixell Slicer";
    minimize: "Minimizar", "Minimize";
    close: "Fechar", "Close";

    hello: "Oi! Eu sou o Brix.", "Hi! I’m Brix.";
    hello_text: "Um clique e eu instalo o Brixell para você. Leva poucos segundos e não pede senha de administrador.", "One click and I install Brixell for you. It takes a few seconds and needs no administrator password.";
    install: "Instalar", "Install";
    update: "Atualizar o Brixell", "Update Brixell";
    update_text: "Você tem a versão {old} e esta é a {new}. Seus projetos e ajustes continuam como estão.", "You have version {old} and this is {new}. Your projects and settings stay as they are.";
    update_button: "Atualizar", "Update";
    again: "O Brixell já está aqui", "Brixell is already here";
    again_text: "Instalar de novo conserta o aplicativo se algo parou de funcionar. Seus projetos e ajustes continuam como estão.", "Installing again repairs the app if something stopped working. Your projects and settings stay as they are.";
    again_button: "Instalar de novo", "Install again";

    options: "Opções", "Options";
    option_shortcut: "Atalho na área de trabalho", "Desktop shortcut";
    option_files: "Abrir arquivos 3D com o Brixell", "Open 3D files with Brixell";
    option_files_text: "STL, 3MF, OBJ e STEP, com dois cliques", "STL, 3MF, OBJ and STEP, with a double click";
    option_open: "Abrir quando terminar", "Open when finished";
    folder: "Pasta", "Folder";
    folder_change: "Trocar", "Change";

    installing: "Instalando", "Installing";
    step_prepare: "Preparando", "Getting ready";
    step_copy: "Copiando os arquivos", "Copying the files";
    step_webview: "Baixando um componente da Microsoft que falta neste computador", "Downloading a Microsoft component this computer is missing";
    step_finish: "Criando os atalhos", "Creating the shortcuts";
    done: "Tudo pronto", "All set";
    done_opening: "O Brixell já está abrindo.", "Brixell is opening.";
    done_text: "Procure por Brixell no menu do sistema quando quiser imprimir.", "Look for Brixell in the system menu when you want to print.";
    open: "Abrir o Brixell", "Open Brixell";

    running: "O Brixell está aberto", "Brixell is open";
    running_text: "Salve o que estiver fazendo e feche o aplicativo. Eu continuo sozinho assim que ele fechar.", "Save what you are doing and close the app. I go on by myself as soon as it closes.";
    cancel: "Cancelar", "Cancel";

    failed: "Não deu certo", "That didn’t work";
    failed_remove: "Não consegui remover", "I couldn’t remove it";
    failed_text: "Nada seu foi apagado. O sistema respondeu:", "Nothing of yours was deleted. The system said:";
    cut_text: "O arquivo veio incompleto. Baixe o instalador de novo pelo site.", "The file is incomplete. Download the installer again from the website.";
    retry: "Tentar de novo", "Try again";
    download: "Baixar de novo", "Download again";

    remove: "Remover o Brixell?", "Remove Brixell?";
    remove_text: "Os projetos que você salvou nas suas pastas ficam onde estão.", "The projects you saved in your folders stay where they are.";
    wipe: "Apagar também ajustes e biblioteca", "Also delete settings and library";
    wipe_text: "Perfis, contas e modelos guardados no app", "Profiles, accounts and models kept in the app";
    remove_button: "Remover", "Remove";
    keep: "Manter", "Keep it";
    removing: "Removendo", "Removing";
    step_remove: "Apagando os arquivos do aplicativo", "Deleting the app’s files";
    removed: "Brixell removido", "Brixell is gone";
    removed_text: "Obrigado por testar. Se algo incomodou, conte para a gente: é assim que ele melhora.", "Thanks for trying it. If something bothered you, tell us: that is how it gets better.";
    feedback: "Contar o motivo", "Tell us why";
}

pub fn words(lang: Lang) -> &'static Words {
    match lang {
        Lang::Pt => &PT,
        Lang::En => &EN,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_language_of_the_system() {
        assert_eq!(Lang::of("pt-BR"), Lang::Pt);
        assert_eq!(Lang::of("pt_BR.UTF-8"), Lang::Pt);
        assert_eq!(Lang::of("de-DE"), Lang::En);
        assert_eq!(Lang::of(""), Lang::En);
    }
}
