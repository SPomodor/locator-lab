const shadow = document.getElementById('shadow-demo').attachShadow({mode:'open'});
shadow.innerHTML=`<style>button{font:11px 'Segoe UI',sans-serif;background:#f7f6f3;border:1px solid #eaeaea;border-radius:4px;color:#2f3437;padding:12px;width:100%;cursor:pointer}button:hover{background:#efeeeb}button:focus-visible{outline:2px solid #787774;outline-offset:3px}</style><button data-testid="shadow-action">Кнопка внутри Shadow DOM</button>`;
document.querySelectorAll('button').forEach(button=>button.addEventListener('click',()=>{button.dataset.clicked='true';}));
